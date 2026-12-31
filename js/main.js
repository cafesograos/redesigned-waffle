const API_BASE = "https://cafesograos-backend-production.up.railway.app";

// Eventos customizados do funil de carrinho/checkout (pedido do dono,
// 01/12/2026: quer saber onde exatamente quem visita o site desiste --
// preencheu CEP mas não nome, chegou a tentar finalizar mas faltou CPF,
// etc.) -- manda pro GA4 e pro Pixel da Meta, os dois já carregados em
// toda página do site. Nome em português pra ficar claro direto no
// relatório do Analytics/Ads Manager, sem precisar traduzir.
function rastrearFunil(nomeEvento, params) {
  if (window.gtag) gtag('event', nomeEvento, params || {});
  if (window.fbq) fbq('trackCustom', nomeEvento, params || {});
}

// API de Conversões da Meta (Tarefa 2, docs/instrucoes-site-checkout-e-capi.md):
// guarda de qual campanha a pessoa veio NA PRIMEIRA VISITA (localStorage, não
// sessionStorage -- precisa sobreviver a vários dias até ela voltar pra
// comprar) -- só grava se a URL realmente trouxer algum desses parâmetros, e
// só se ainda não tiver nada guardado, pra não perder a campanha original só
// porque ela clicou num link qualquer do site sem UTM depois.
function capturarOrigemCampanha() {
  // Navegador com armazenamento bloqueado (modo privado em alguns navegadores,
  // extensão de privacidade) pode lançar erro só de TOCAR no localStorage --
  // sem o try/catch, isso travava o script inteiro logo no topo do arquivo e
  // derrubava o carrinho junto, pra todo mundo nesse navegador.
  try {
    const params = new URLSearchParams(window.location.search);
    const origem = {
      source: params.get('utm_source') || '',
      medium: params.get('utm_medium') || '',
      campaign: params.get('utm_campaign') || '',
      content: params.get('utm_content') || '',
      fbclid: params.get('fbclid') || ''
    };
    const temAlgo = Object.values(origem).some(Boolean);
    if (temAlgo && !localStorage.getItem('origem_campanha')) {
      localStorage.setItem('origem_campanha', JSON.stringify(origem));
    }
  } catch (err) { /* armazenamento bloqueado -- segue sem guardar a origem */ }
}
capturarOrigemCampanha();

function lerCookie(nome) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + nome + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : '';
}

// _fbc (clique de anúncio) pode não existir como cookie ainda (primeiro
// clique, antes do pixel gravar) -- nesse caso monta no formato oficial da
// Meta a partir do fbclid da URL (fb.1.<timestamp_ms>.<fbclid>), senão a
// correspondência desse clique específico se perde.
function dadosMetaParaCheckout() {
  const fbp = lerCookie('_fbp');
  let fbc = lerCookie('_fbc');
  if (!fbc) {
    const fbclid = new URLSearchParams(window.location.search).get('fbclid');
    if (fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`;
  }
  let utm = { source: '', medium: '', campaign: '', content: '' };
  try {
    const origemGuardada = JSON.parse(localStorage.getItem('origem_campanha') || 'null');
    if (origemGuardada) utm = origemGuardada;
  } catch (err) { /* localStorage corrompido não pode travar o checkout */ }
  return { fbp, fbc, utm };
}

let activeFilter = "todos";
let searchQuery = "";
// Lembra se a vitrine estava em modo carrossel na última renderização --
// sem isso, toda vez que renderProducts() roda de novo por outro motivo
// (troca de idioma, atualização por minuto da Black Friday) o scroll do
// carrossel voltaria pro início, mesmo sem o usuário ter trocado de aba.
let modoCarrosselAnterior = null;
// Tira acento pra comparar ("cafe" acha "café") -- erro de digitação comum
// em busca em português, sem acento no teclado ou no celular.
function normalizarBusca(s) {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const PRODUTO_PAGINA = {
  'cafe-tradicional-500-moido': 'cafe-tradicional-500g.html',
  'cafe-especial-500-grao': 'cafe-especial-500g.html',
  'cafe-especial-500-moido': 'cafe-especial-500g.html',
  'drip-coffee-caixa-10': 'drip-coffee.html',
  'drip-coffee-unidade': 'drip-coffee.html',
  'caixa-drip-coffee-vazia': 'caixa-presente-drip-coffee.html'
};

// Único ponto de configuração da regra de frete grátis -- vem sempre de
// GET /api/config (o mesmo FRETE_GRATIS que o backend usa pra valer o
// frete de verdade no checkout), nunca digitado aqui. O valor que já está
// escrito nas páginas HTML (barra do topo) é só o retrato do que valia no
// momento da publicação -- se o JS não carregar, ele fica estático, mas
// assim que carrega, passa a refletir a config ao vivo sozinho.
let FRETE_GRATIS_CONFIG = null;
// Black Friday 27-30/11/2026 (manual do Gustavo, 26/11/2026) -- mesma ideia
// do frete grátis acima: só o backend sabe os horários/valores de verdade,
// o front só espelha. Datas com fuso -03:00 explícito, então Date.parse()
// acerta sozinho não importa o fuso do navegador de quem acessa.
let BLACK_FRIDAY_CONFIG = null;
// Copo de brinde de pedido grande (dono, 31/12/2026) -- { ativo, minimo,
// esgotado }, mesma ideia das duas configs acima: o front só espelha, quem
// decide de verdade é o backend (/api/create-preference). "esgotado" vem
// pronto (sim/não) do servidor -- o front nunca sabe quantos copos sobram
// de verdade, só se a promoção ainda está valendo.
let COPO_BRINDE_CONFIG = null;
// Recalcula a fase a partir dos horários (nunca usa o campo "fase" cru do
// fetch, que fica parado no que valia no momento em que a página carregou)
// -- sem isso, quem deixasse a aba aberta atravessando a virada de 00h não
// veria a oferta começar/acabar sozinha, só atualizando se recarregasse a
// página. Mesma lógica de blackFridayFase() em server.js.
function blackFridayFase() {
  if (!BLACK_FRIDAY_CONFIG) return 'antes';
  const agora = Date.now();
  if (agora < Date.parse(BLACK_FRIDAY_CONFIG.inicio)) return 'antes';
  if (agora <= Date.parse(BLACK_FRIDAY_CONFIG.fimNormal)) return 'ativo';
  if (agora <= Date.parse(BLACK_FRIDAY_CONFIG.fimProrrogacao)) return 'prorrogacao';
  return 'depois';
}
function blackFridayAtiva() {
  const fase = blackFridayFase();
  return fase === 'ativo' || fase === 'prorrogacao';
}
// Mesma regra de blackFridayBeneficios (server.js) / Cart.beneficiosBlackFriday
// (cart.js), mas pra um valor solto -- usada na vitrine pra mostrar, no
// próprio card de um kit, se o preço dele sozinho já destrava o copo/frete
// da Black (sem depender do resto do carrinho).
function blackFridayBeneficiosPara(subtotal) {
  if (!blackFridayAtiva() || !BLACK_FRIDAY_CONFIG) return null;
  const valor = Number((Number(subtotal) || 0).toFixed(2));
  const { minimoCopo, minimoFrete, minimoAmbos } = BLACK_FRIDAY_CONFIG;
  return {
    copo: (valor >= minimoCopo && valor < minimoFrete) || valor >= minimoAmbos,
    freteGratis: valor >= minimoFrete
  };
}
const freteGratisConfigPronta = fetch(`${API_BASE}/api/config`)
  .then((r) => r.json())
  .then((data) => {
    FRETE_GRATIS_CONFIG = data.freteGratis;
    BLACK_FRIDAY_CONFIG = data.blackFriday || null;
    COPO_BRINDE_CONFIG = data.copoBrinde || null;
  })
  .catch((err) => console.warn('Não foi possível carregar a config de frete grátis:', err));

function freteGratisMinimo(escopo) {
  if (!FRETE_GRATIS_CONFIG) return null;
  const faixa = FRETE_GRATIS_CONFIG.faixas.find((f) => f.escopo === escopo);
  return faixa ? faixa.minimo : null;
}

// Os 3 valores formatados (sem casa decimal) usados na frase de benefícios
// da Black, compartilhados pelas duas versões da frase abaixo -- pra só ter
// um lugar pra mudar o formato (ex. se um dia precisar de casa decimal).
function _blackFridayLimitesFormatados() {
  return {
    minimoCopo: BLACK_FRIDAY_CONFIG.minimoCopo.toFixed(0),
    minimoFrete: BLACK_FRIDAY_CONFIG.minimoFrete.toFixed(0),
    minimoAmbos: BLACK_FRIDAY_CONFIG.minimoAmbos.toFixed(0)
  };
}

// Frase única explicando as 3 faixas da Black, usada na barra do topo (só
// português, ver atualizarAnnounceBar abaixo) e no banner (traduzido, ver
// textoBeneficiosBlackI18n) -- escrita pra deixar claro que copo e frete são
// faixas SEPARADAS (R$170-300 só tem frete, sem copo) e que os dois juntos só
// valem a partir de R$300. A versão anterior ("copo a partir de R$150 e
// frete a partir de R$170") lia como se os dois valessem juntos desde
// R$150/170, o que não é verdade -- gerou reclamação de confusão.
function textoBeneficiosBlack() {
  const { minimoCopo, minimoFrete, minimoAmbos } = _blackFridayLimitesFormatados();
  return `Acima de R$${minimoCopo}: copo de brinde. Acima de R$${minimoFrete}: frete grátis. Acima de R$${minimoAmbos}: copo + frete grátis juntos!`;
}

// Mesma frase, traduzida -- só pro banner da home (nunca pra barra do topo,
// que fica em português de propósito, pedido do dono).
function textoBeneficiosBlackI18n() {
  return t('black_beneficios', _blackFridayLimitesFormatados());
}

// Barra do topo: "a partir de R$X" usa sempre a faixa mais barata (hoje,
// Araraquara) -- se a config mudar, atualiza sozinha, sem editar HTML.
function atualizarAnnounceBar() {
  const bar = document.querySelector('.announce-bar');
  if (!bar) return;
  // Durante a Black, a barra do topo troca pra mensagem da promoção (só em
  // português, pedido do dono) em vez do aviso de frete grátis normal.
  if (blackFridayAtiva()) {
    bar.textContent = `🔥 BLACK FRIDAY: ${textoBeneficiosBlack()}`;
    return;
  }
  if (!FRETE_GRATIS_CONFIG) return;
  const menor = Math.min(...FRETE_GRATIS_CONFIG.faixas.map((f) => f.minimo));
  // Durante a Natal (depois da Black, nunca junto -- a Black sempre vem
  // antes), a barra do topo avisa o prazo de entrega em vez do aviso de
  // frete grátis normal. Só em português, mesmo critério da Black acima.
  // "menor" continua vindo da config de verdade -- só o resto da frase muda.
  if (natalAtiva()) {
    bar.textContent = `🎁 Despachamos em até 1 dia útil · Frete grátis a partir de R$${menor % 1 === 0 ? menor.toFixed(0) : menor.toFixed(2).replace('.', ',')}, conforme a sua região`;
    return;
  }
  bar.textContent = t('announce_bar', { valor: menor % 1 === 0 ? menor.toFixed(0) : menor.toFixed(2).replace('.', ',') });
}
freteGratisConfigPronta.then(atualizarAnnounceBar);

// Dica de frete grátis dentro do próprio carrinho, mostrada antes da pessoa
// calcular o CEP (pedido do dono, 10/12/2026 -- diagnóstico do funil mostrou
// quase ninguém preenchendo nada depois de ver o frete, hipótese de "susto"
// com o valor sem nenhum contexto antes). Mesma faixa mais barata usada na
// barra do topo -- Cart.render() (cart.js) decide quando esconder (depois
// que o frete real do CEP chega).
function atualizarFreteDica() {
  const el = document.getElementById('cartFreteDica');
  if (!el || !FRETE_GRATIS_CONFIG) return;
  const menor = Math.min(...FRETE_GRATIS_CONFIG.faixas.map((f) => f.minimo));
  el.textContent = t('cart_frete_dica', { valor: menor % 1 === 0 ? menor.toFixed(0) : menor.toFixed(2).replace('.', ',') });
}
freteGratisConfigPronta.then(atualizarFreteDica);
// Reavalia a cada minuto -- cobre quem deixa a aba aberta bem na virada do
// início/fim da promoção (00h de sexta, fim de domingo/prorrogação),
// atualizando a barra, o carrinho e o banner sozinhos, sem precisar
// recarregar a página.
setInterval(() => {
  atualizarAnnounceBar();
  atualizarFreteDica();
  atualizarAraraquaraSubtitle();
  if (typeof atualizarNatal === 'function') atualizarNatal();
  if (typeof Cart !== 'undefined') Cart.render();
  if (typeof renderProducts === 'function') renderProducts();
}, 60000);

// Banner Black Friday (só existe na home) -- liga/desliga e atualiza a
// contagem regressiva sozinho, nunca precisa editar o HTML na mão.
// ?teste-black=1 na URL força mostrar o banner fora do horário real, só pra
// conferir o visual (nunca muda preço/frete/brinde -- isso é sempre decidido
// pelo servidor, nunca por esse parâmetro de teste).
function formatarContagemBlack(ms) {
  if (ms < 0) ms = 0;
  const segTotal = Math.floor(ms / 1000);
  const dias = Math.floor(segTotal / 86400);
  const horas = Math.floor((segTotal % 86400) / 3600);
  const min = Math.floor((segTotal % 3600) / 60);
  const seg = segTotal % 60;
  const partes = [];
  if (dias > 0) partes.push({ valor: dias, rotulo: dias === 1 ? t('black_countdown_dia') : t('black_countdown_dias') });
  partes.push({ valor: horas, rotulo: t('black_countdown_h') });
  partes.push({ valor: min, rotulo: t('black_countdown_min') });
  partes.push({ valor: seg, rotulo: t('black_countdown_seg') });
  return partes.map((p) => `<div class="unidade"><strong>${String(p.valor).padStart(2, '0')}</strong><span>${p.rotulo}</span></div>`).join('');
}
function atualizarBannerBlackFriday() {
  const secao = document.getElementById('bannerBlackFriday');
  if (!secao || !BLACK_FRIDAY_CONFIG) return;
  const testeBlack = new URLSearchParams(location.search).get('teste-black') === '1';
  let fase = blackFridayFase();
  if (testeBlack && fase === 'antes') fase = 'ativo'; // só pra ver o visual antes da hora chegar
  if (fase === 'depois' && !testeBlack) {
    secao.hidden = true;
    return;
  }
  secao.hidden = false;
  const tituloEl = document.getElementById('bannerBlackTitulo');
  const textoEl = document.getElementById('bannerBlackTexto');
  const countdownEl = document.getElementById('bannerBlackCountdown');
  let alvo;
  if (fase === 'antes') {
    tituloEl.textContent = t('black_banner_titulo_antes');
    textoEl.textContent = t('black_banner_texto_antes', { beneficios: textoBeneficiosBlackI18n() });
    alvo = Date.parse(BLACK_FRIDAY_CONFIG.inicio);
  } else if (fase === 'prorrogacao') {
    tituloEl.textContent = t('black_banner_titulo_prorrogacao');
    textoEl.textContent = t('black_banner_texto_prorrogacao', { beneficios: textoBeneficiosBlackI18n() });
    alvo = Date.parse(BLACK_FRIDAY_CONFIG.fimProrrogacao);
  } else {
    tituloEl.textContent = t('black_banner_titulo_ativo');
    textoEl.textContent = t('black_banner_texto_ativo', { beneficios: textoBeneficiosBlackI18n() });
    alvo = Date.parse(BLACK_FRIDAY_CONFIG.fimNormal);
  }
  countdownEl.innerHTML = formatarContagemBlack(alvo - Date.now());
}
freteGratisConfigPronta.then(() => {
  if (!document.getElementById('bannerBlackFriday')) return; // só existe na home
  atualizarBannerBlackFriday();
  setInterval(atualizarBannerBlackFriday, 1000);
});

// Edição de Natal (01-28/12/2026, pedido do dono 08/12/2026 -- desliga dia 28,
// alguns dias depois do Natal em si) -- liga/desliga sozinha por data, nunca
// editada na mão depois de publicada (mesma ideia da Black Friday). Diferente
// da Black, não mexe em preço/frete/estoque -- só troca mensagem e visual --
// por isso a data fica fixa aqui mesmo, sem depender de nenhuma config do
// backend. ?teste-natal=1 na URL força mostrar fora da janela real, só pra
// conferir o visual (nunca usado pra decidir nada que afete cobrança).
const NATAL_INICIO = Date.parse('2026-12-01T00:00:00-03:00');
const NATAL_FIM = Date.parse('2026-12-28T23:59:59-03:00');
function natalAtiva() {
  if (new URLSearchParams(location.search).get('teste-natal') === '1') return true;
  const agora = Date.now();
  return agora >= NATAL_INICIO && agora <= NATAL_FIM;
}
// Black sempre vence se as duas datas um dia se encostarem (nunca aconteceu
// até hoje, mas as duas são configuráveis -- a Black pelo backend, a Natal
// aqui -- então não dá pra confiar só nisso nunca acontecer). Usada em TUDO
// que é visual de Natal (header, hero, fotos de produto), não só na barra do
// topo (atualizarAnnounceBar já guarda a Black primeiro, por conta própria).
function edicaoNatalAtiva() {
  return natalAtiva() && !blackFridayAtiva();
}
// Fotos com tema de Natal que alguns produtos ganharam (08/12/2026) -- troca
// pra versão normal sozinha quando a Natal acabar (pedido do dono: "fica até
// dia 28/12, depois volta ao normal"), em vez de ficar uma foto de Natal
// perdida no ar em janeiro só porque alguém esqueceu de trocar na mão. Chave
// é o caminho normal (o que já está em PRODUCTS), valor é a versão de Natal.
const IMAGENS_NATAL = {
  'assets/produto-tradicional-250.jpg': 'assets/produto-tradicional-250-natal.jpg',
  'assets/produto-combo-experiencia.jpg': 'assets/produto-combo-experiencia-natal.jpg',
  'assets/produto-combo-classicos.jpg': 'assets/produto-combo-classicos-natal.jpg',
  'assets/produto-combo-trio.jpg': 'assets/produto-combo-trio-natal.jpg'
};
// Usada tanto por montarCardProdutoHtml (card novo) quanto por renderProducts
// (card já existente, re-sincronizado) -- um só lugar decidindo qual foto
// mostrar, pra nunca ficar uma tela com a de Natal e outra com a normal.
function imagemAtual(p) {
  if (!p.img) return p.img;
  return (edicaoNatalAtiva() && IMAGENS_NATAL[p.img]) || p.img;
}
// Mesma troca, pro array usado na galeria em tela cheia (Lightbox) -- sem
// isso, o card mostrava a foto de Natal mas clicar pra ampliar abria a foto
// normal, incoerente com o que a pessoa acabou de clicar.
function imagensAtuais(p) {
  if (!p.imgs) return p.imgs;
  return p.imgs.map((img) => (edicaoNatalAtiva() && IMAGENS_NATAL[img]) || img);
}
function atualizarNatal() {
  const ativa = edicaoNatalAtiva();
  document.documentElement.classList.toggle('natal-ativo', ativa);

  // Ornamento ao lado da logo em TODA página -- inserido pelo JS em vez de
  // editar o <header> de cada página na mão; some sozinho quando a Natal
  // acabar, mesmo numa aba que ficou aberta atravessando a virada.
  document.querySelectorAll('.logo').forEach((logo) => {
    const orn = logo.querySelector('.natal-ornamento');
    if (ativa) {
      if (!orn) {
        const span = document.createElement('span');
        span.className = 'natal-ornamento';
        span.textContent = '🎄';
        logo.appendChild(span);
      }
    } else if (orn) {
      orn.remove();
    }
  });

  // Varredura genérica: qualquer <img> na página (não só os cards de produto
  // sincronizados por renderProducts/montarCardProdutoHtml) cujo src bata com
  // uma chave (ou valor) de IMAGENS_NATAL troca sozinha -- cobre atalhos
  // estáticos sem data-id, como os cards de "Comece por aqui" na home, que
  // nunca passam pelo ciclo normal de renderização do catálogo.
  document.querySelectorAll('img').forEach((img) => {
    const atual = img.getAttribute('src');
    if (!atual) return;
    if (ativa && IMAGENS_NATAL[atual]) {
      img.setAttribute('src', IMAGENS_NATAL[atual]);
    } else if (!ativa) {
      const normal = Object.keys(IMAGENS_NATAL).find((k) => IMAGENS_NATAL[k] === atual);
      if (normal) img.setAttribute('src', normal);
    }
  });

  // Hero da home (só existe em index.html) -- todo valor "normal" abaixo é
  // escrito na hora (não lido do HTML), pra sempre refletir o idioma atual
  // certo mesmo numa troca de idioma bem na virada da Natal pro normal.
  const heroText = document.querySelector('.hero-text');
  const heroProduto = document.querySelector('.hero-produto');
  if (!heroText || !heroProduto) return; // outras páginas não têm hero

  const eyebrowEl = heroText.querySelector('.eyebrow');
  if (eyebrowEl) eyebrowEl.textContent = ativa ? t('hero_eyebrow_natal') : t('hero_eyebrow');
  const h1El = heroText.querySelector('h1');
  if (h1El) h1El.textContent = ativa ? t('hero_title_natal') : t('hero_title');
  const subEl = heroText.querySelector('.hero-sub');
  if (subEl) subEl.textContent = ativa ? t('hero_subtitle_natal') : t('hero_subtitle');
  const ctaEl = heroText.querySelector('.hero-ctas .btn-primary');
  if (ctaEl) {
    ctaEl.textContent = ativa ? t('hero_cta_natal') : t('hero_cta');
    ctaEl.setAttribute('href', ativa ? 'index.html?categoria=kits#produtos' : '#produtos');
  }

  // Produto em destaque: Combo Experiência (já vem com caixa de presente,
  // perfeito pro Natal) no lugar do Drip Coffee de sempre. Fora do Natal,
  // o link vai pra Caixa com 8 (23/12/2026, mesma decisão da página do
  // Drip Coffee em si) -- e o selo "Mais vendido" some nesse caso, porque
  // essa opção não tem venda real que confirme a afirmação.
  const combo = (typeof PRODUCTS !== 'undefined') ? PRODUCTS.find((p) => p.id === 'combo-experiencia-so-graos') : null;
  heroProduto.setAttribute('href', ativa
    ? 'index.html?categoria=kits#produto-combo-experiencia-so-graos'
    : 'drip-coffee.html?sku=drip-coffee-caixa-10');
  const seloEl = heroProduto.querySelector('.hero-produto-selo');
  if (seloEl) {
    seloEl.style.display = ativa ? 'inline-block' : 'none';
    seloEl.textContent = t('selo_presente_natal');
  }
  const imgEl = heroProduto.querySelector('img');
  if (imgEl) {
    imgEl.src = ativa ? IMAGENS_NATAL['assets/produto-combo-experiencia.jpg'] : 'assets/produto-drip-coffee.jpg';
    imgEl.alt = ativa && combo ? nomeProduto(combo) : 'Drip Coffee';
  }
  const strongEl = heroProduto.querySelector('strong');
  if (strongEl) strongEl.textContent = ativa && combo ? nomeProduto(combo) : t('comece_card3_produto');
}
freteGratisConfigPronta.then(atualizarNatal);
// Reavaliada a cada troca de idioma dentro do onLanguageChange principal
// (mais abaixo no arquivo) e a cada 60s junto com a Black (ver setInterval
// logo depois dele) -- não encadeia aqui porque esse onLanguageChange
// principal é quem de fato sobrevive (é redefinido direto, sem encadear,
// mais abaixo); um gancho aqui seria sobrescrito e nunca chamado.

// Subtítulo da página de Araraquara: mesma ideia da barra do topo, mas com
// o valor da faixa "araraquara-regiao" -- muda sozinho se a config mudar,
// nunca precisa editar o HTML. Durante a Black, a faixa normal de Araraquara
// (R$100) deixa de valer (vira R$170 nacional, igual o resto do Brasil) --
// sem esse desvio, a frase continuava dizendo "a partir de R$100" e "a
// condição mais generosa do site", que fica falso durante a promoção.
function atualizarAraraquaraSubtitle() {
  const el = document.querySelector('[data-i18n="araraquara_page_subtitle"]');
  if (!el) return;
  if (blackFridayAtiva()) {
    el.textContent = t('black_araraquara_subtitle', { minimoFrete: BLACK_FRIDAY_CONFIG.minimoFrete.toFixed(0) });
    return;
  }
  const valor = freteGratisMinimo('araraquara-regiao');
  if (valor === null) return;
  el.textContent = t('araraquara_page_subtitle', { valor: valor % 1 === 0 ? valor.toFixed(0) : valor.toFixed(2).replace('.', ',') });
}
freteGratisConfigPronta.then(atualizarAraraquaraSubtitle);
// Se o carrinho já tinha sido desenhado antes dessa config chegar (corrida
// normal entre o fetch e a primeira renderização), redesenha pra mostrar
// a faixa/brinde da Black Friday sem precisar a pessoa mexer no carrinho.
freteGratisConfigPronta.then(() => { if (typeof Cart !== 'undefined') Cart.render(); });
// Mesma corrida de novo: se a vitrine já tiver sido desenhada antes dessa
// config chegar, redesenha pra aplicar badge/ordem dos combos da Black sem
// esperar o próximo minuto do setInterval acima.
freteGratisConfigPronta.then(() => { if (typeof renderProducts === 'function') renderProducts(); });

// Nome/descrição do produto no idioma atual — cai pro português se a
// tradução específica não existir (ex.: catálogo local desatualizado) ou se
// i18n.js não tiver terminado de carregar a tempo (visto em produção: uma
// falha de rede no carregamento do script derrubava a vitrine inteira, já
// que esse ReferenceError não tratado interrompia carregarCatalogo() antes
// de renderProducts() rodar).
function idiomaSufixo() {
  const lang = typeof idiomaAtual === 'function' ? idiomaAtual() : 'pt';
  return lang === 'pt' ? '' : `_${lang}`;
}
function nomeProduto(p) { return p[`nome${idiomaSufixo()}`] || p.nome; }
function descricaoProduto(p) { return p[`descricao${idiomaSufixo()}`] || p.descricao; }
function nomeCategoria(c) { return c[`nome${idiomaSufixo()}`] || c.nome; }

// Tira de categorias no topo (estilo "mega menu" da Baggio): cada categoria
// que tem produto vira um dropdown listando os produtos dela direto (ex:
// "Acessórios" mostra "Copo" e "Caixa de presente" sem precisar
// passar pelo filtro da vitrine primeiro) -- clicar num produto do dropdown
// já leva direto pra ele (ver handler de clique mais abaixo).
function renderCategoryStrip() {
  const strip = document.getElementById('categoryStrip');
  if (!strip) return;
  // Fora da home não existe vitrine pra filtrar (#produtosGrid não existe) —
  // sem isso, clicar numa categoria em qualquer página de produto/conteúdo
  // não fazia nada visível (o link só mudava a URL pro #produtos inexistente
  // e o clique era interceptado por um listener que também não achava nada
  // pra filtrar). Agora manda pra home já com a categoria certa na URL.
  const estaNaHome = !!document.getElementById('produtosGrid');
  const destino = (categoriaId, produtoId) => {
    const hash = produtoId ? `#produto-${encodeURIComponent(produtoId)}` : '#produtos';
    return estaNaHome ? hash : `index.html?categoria=${categoriaId}${hash}`;
  };
  strip.innerHTML = CATEGORIES.map((c) => {
    const produtosDaCategoria = PRODUCTS.filter((p) => (p.categorias || []).includes(c.id));
    return `
      <div class="category-item${produtosDaCategoria.length ? ' has-dropdown' : ''}">
        <a href="${destino(c.id)}" data-filter="${c.id}" class="category-trigger">${nomeCategoria(c)}</a>
        ${produtosDaCategoria.length ? `
          <div class="category-dropdown">
            ${produtosDaCategoria.map((p) => `<a href="${destino(c.id, p.id)}" data-filter="${c.id}" data-produto="${escapeHtml(p.id)}">${escapeHtml(nomeProduto(p))}</a>`).join('')}
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

// No mobile, a faixa de categorias sempre visível embaixo do header empurrava
// todo o conteúdo da página pra baixo (até 5 linhas de categoria antes de
// qualquer coisa aparecer -- achado numa varredura de design, 01/12/2026).
// Em vez de remover a navegação por categoria, move o mesmo elemento (com
// os mesmos dropdowns/eventos, que são delegados em document e não quebram
// com a troca de lugar) pra dentro do menu hambúrguer no mobile, e devolve
// pro lugar original (embaixo do header) assim que a tela cresce de novo.
function ajustarPosicaoCategoryStrip() {
  const strip = document.getElementById('categoryStrip');
  const mainNav = document.getElementById('mainNav');
  const headerInner = document.querySelector('.header-inner');
  if (!strip || !mainNav || !headerInner) return;
  // Mesmo breakpoint do menu hambúrguer em css/style.css (1220px desde
  // 10/12/2026) -- o hambúrguer entra bem antes dos 800px de "celular" (ver
  // comentário lá), então a categoria precisa seguir pro mesmo lugar na
  // mesma hora, senão ela ficava flutuando sozinha na barra antiga enquanto
  // o resto do menu já tinha virado hambúrguer.
  const ehMobile = window.matchMedia('(max-width: 1220px)').matches;
  if (ehMobile && strip.parentElement !== mainNav) {
    mainNav.prepend(strip);
  } else if (!ehMobile && strip.parentElement !== headerInner.parentElement) {
    headerInner.insertAdjacentElement('afterend', strip);
  }
}
window.addEventListener('resize', ajustarPosicaoCategoryStrip);

// Rola até o card e pisca um destaque nele -- usado tanto por quem chega de
// outra página (index.html?categoria=X#produto-Y) quanto por quem clica no
// dropdown já estando na home (ver handler de clique mais abaixo).
function destacarProduto(produtoId) {
  const card = document.getElementById(`produto-${produtoId}`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.add('produto-destacado');
  setTimeout(() => card.classList.remove('produto-destacado'), 2500);
}

// Pastilhas de filtro acima da grade de produtos
function renderFilterPills() {
  const pills = document.getElementById('filterPills');
  if (!pills) return;
  const all = [{ id: "todos", nome: t('filter_todos') }, ...CATEGORIES];
  pills.innerHTML = all.map(c => `
    <button class="pill ${activeFilter === c.id ? 'active' : ''}" data-filter="${c.id}">${c.id === 'todos' ? c.nome : nomeCategoria(c)}</button>
  `).join('');
}

// Busca da vitrine: filtra junto com a categoria ativa (ver renderProducts).
// Rastreia só a primeira vez que a pessoa usa a busca por visita -- não tem
// por que mandar um evento por letra digitada.
document.getElementById('buscaProdutos')?.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  renderProducts();
  if (searchQuery.trim() && !lerArmazenamento('session', 'funil_busca_usada_enviado')) {
    gravarArmazenamento('session', 'funil_busca_usada_enviado', '1');
    rastrearFunil('funil_busca_usada');
  }
});

function priceHtml(p) {
  if (p.precoOriginal) {
    const desconto = Math.round((1 - p.preco / p.precoOriginal) * 100);
    return `
      <span class="produto-preco-linha">
        <span class="produto-preco-original">R$ ${p.precoOriginal.toFixed(2).replace('.', ',')}</span>
        <span class="produto-desconto">-${desconto}%</span>
      </span>
      <span class="produto-preco">R$ ${p.preco.toFixed(2).replace('.', ',')}</span>
    `;
  }
  return `
    <span class="produto-preco-linha" aria-hidden="true" style="visibility:hidden">
      <span class="produto-preco-original">R$ 0,00</span>
      <span class="produto-desconto">-0%</span>
    </span>
    <span class="produto-preco">R$ ${p.preco.toFixed(2).replace('.', ',')}</span>
  `;
}

// Peso em texto (500 g, 1 kg) -- mesma unidade que os cards estáticos do
// HTML já usam, pra não ficar nada diferente quando o JS reconstrói do zero.
// Usa pesoExibicaoGramas (peso líquido anunciado) quando existir, nunca
// pesoGramas direto -- esse é o peso COM embalagem, usado só pro cálculo de
// frete, e em produtos com embalagem proporcionalmente mais pesada (ex. o
// 250g, que soma uns 30g de embalagem) mostrar esse número pro cliente batia
// errado com o próprio nome do produto (ex. "250g" no nome, "280 g" no peso).
function pesoHtml(p) {
  // Acessório (copo, caixa vazia) não é vendido por peso -- o pesoGramas
  // dele é só o peso de envio, mostrar isso pro cliente só confundia (ex.:
  // "30 g" num copo). Mostra peso só pra produto de café/kit de verdade.
  if ((p.categorias || []).includes('acessorios')) return '';
  const gramas = p.pesoExibicaoGramas ?? p.pesoGramas;
  return gramas >= 1000
    ? `${(gramas / 1000).toFixed(1).replace('.0', '').replace('.', ',')} kg`
    : `${gramas} g`;
}

// "mais_vendido" é uma chave interna (ver badge no catálogo), não texto
// pronto -- traduz igual o resto do site; os outros valores (84 SCA, Combo,
// Kit) seguem como texto fixo mesmo, só em português, igual já era antes.
// Usado tanto ao montar card novo quanto ao sincronizar um já existente.
function textoDoBadge(p) {
  return p.badge === 'mais_vendido' ? t('selo_mais_vendido') : p.badge;
}

// Pontinhos de intensidade (1-10, comprimido em 5 pontos -- ver campo
// "intensidade" no catálogo). Só produtos com torra conhecida (Tradicional/
// Especial) têm esse campo; o resto do catálogo (Drip Coffee, kits,
// acessórios) não mostra nada, em vez de inventar um número sem base real.
function intensidadeHtml(p) {
  if (p.intensidade == null) return '';
  const pontos = 5;
  const cheios = Math.round((p.intensidade / 10) * pontos);
  let bolinhas = '';
  for (let i = 0; i < pontos; i++) {
    bolinhas += `<span class="intensidade-dot${i < cheios ? ' cheio' : ''}"></span>`;
  }
  return `
    <div class="produto-intensidade" title="${escapeHtml(t('intensidade_tooltip'))}">
      <span class="produto-intensidade-label">${escapeHtml(t('intensidade_label'))}</span>
      <span class="produto-intensidade-dots">${bolinhas}</span>
    </div>
  `;
}

// Renderiza a vitrine de produtos, respeitando o filtro ativo. Os produtos
// já vêm escritos no HTML (ver index.html) pra aparecer com JavaScript
// desativado -- em vez de recriar os cards do zero a cada chamada, isso
// sincroniza texto/idioma nos cards que já existem e só mostra/esconde
// conforme o filtro. Only reconstrói do zero se o HTML não tiver os cards
// (fallback de segurança, ex.: página que inclua o grid vazio).
// Escapa dado antes de entrar em template HTML — hoje PRODUCTS só vem de
// products.js (editado só pelo dono) ou da API do servidor, nunca de input
// de cliente, mas o resto do sistema sempre escapa saída mesmo assim (ver
// escapeHtml no backend), então faz o mesmo aqui por consistência e defesa
// em profundidade (ex: se o catálogo um dia aceitar cadastro por formulário).
function escapeHtml(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function montarCardProdutoHtml(p) {
  const nome = escapeHtml(nomeProduto(p));
  const descricao = escapeHtml(descricaoProduto(p));
  const id = escapeHtml(p.id);
  const textoBadge = textoDoBadge(p);
  return `
    <article class="produto-card" id="produto-${id}" data-id="${id}" data-categoria="${escapeHtml((p.categorias || []).join(' '))}">
      ${textoBadge ? `<span class="produto-badge${textoBadge.toUpperCase() === 'PROMOÇÃO' ? ' badge-sale' : ''}"${p.badge.includes('SCA') ? ` title="${escapeHtml(t('sca_tooltip'))}"` : ''}>${escapeHtml(textoBadge)}</span>` : ''}
      <span class="produto-badge-black" hidden></span>
      <div class="produto-img"${p.imgs ? ` data-gallery="${id}"` : ''}>${p.img ? `<img src="${escapeHtml(imagemAtual(p))}" alt="${nome}" loading="lazy">` : ''}</div>
      <div class="produto-info">
        <h3>${nome}</h3>
        <p>${descricao}</p>
        ${intensidadeHtml(p)}
        ${PRODUTO_PAGINA[p.id] ? `<a href="${escapeHtml(PRODUTO_PAGINA[p.id])}?sku=${id}" class="produto-ficha-link">${escapeHtml(t('produto_ver_ficha'))}</a>` : ''}
        <p class="produto-kit-black-info" hidden></p>
        <div class="produto-footer">
          <div class="produto-precos">
            <span class="produto-peso">${pesoHtml(p)}</span>
            ${priceHtml(p)}
          </div>
          <button class="btn btn-secondary" data-add="${id}">${escapeHtml(t('add_button'))}</button>
        </div>
      </div>
    </article>
  `;
}

function renderProducts() {
  const grid = document.getElementById('produtosGrid');
  if (!grid) return;
  const porCategoria = activeFilter === "todos"
    ? PRODUCTS
    : PRODUCTS.filter(p => (p.categorias || []).includes(activeFilter));
  const buscaNormalizada = normalizarBusca(searchQuery);
  const items = !buscaNormalizada ? porCategoria : porCategoria.filter((p) =>
    normalizarBusca(`${nomeProduto(p)} ${descricaoProduto(p)}`).includes(buscaNormalizada)
  );
  const idsVisiveis = new Set(items.map((p) => p.id));
  const idsCatalogoAtual = new Set(PRODUCTS.map((p) => p.id));

  // Tira card de produto que não existe mais no catálogo atual (ex: id
  // trocado, item removido) — senão ficava um card fantasma pra sempre.
  grid.querySelectorAll('[data-id]').forEach((card) => {
    if (!idsCatalogoAtual.has(card.dataset.id)) card.remove();
  });

  PRODUCTS.forEach((p) => {
    let card = grid.querySelector(`[data-id="${p.id}"]`);
    if (!card) {
      // Produto que ainda não tem card no DOM (acabou de entrar no
      // catálogo, ex: carregarCatalogo() trocou PRODUCTS pelo retorno da
      // API) — sem isso, qualquer produto novo nunca aparecia no site,
      // só a API confirmava que ele existia.
      grid.insertAdjacentHTML('beforeend', montarCardProdutoHtml(p));
      card = grid.querySelector(`[data-id="${p.id}"]`);
    }
    card.hidden = !idsVisiveis.has(p.id);
    // Card estático já escrito no HTML (ver comentário acima de produtosGrid)
    // não nasce com esse id -- sem isso, o menu de categorias não acha o
    // card pra rolar/destacar quando o produto já existia antes do JS entrar.
    if (!card.id) card.id = `produto-${p.id}`;
    const h3 = card.querySelector('h3');
    const descEl = card.querySelector('p');
    const btn = card.querySelector('[data-add]');
    const img = card.querySelector('img');
    if (h3) h3.textContent = nomeProduto(p);
    if (descEl) descEl.textContent = descricaoProduto(p);
    if (btn) btn.textContent = t('add_button');
    if (img) {
      img.alt = nomeProduto(p);
      // Foto de Natal entra/sai sozinha aqui também -- sem isso, um card que
      // já nasceu no HTML estático (ex.: os 6 fixos em index.html) nunca
      // trocava de foto quando a Edição de Natal ligava/desligava, só os
      // cards montados do zero por montarCardProdutoHtml() pegavam a certa.
      if (p.img) img.src = imagemAtual(p);
    }
    // Preço/desconto também precisam ser sincronizados aqui -- sem isso, um
    // card que já nasceu no HTML estático (ver comentário acima de
    // produtosGrid) nunca atualiza o preço mostrado quando o catálogo muda,
    // só os cards montados do zero por montarCardProdutoHtml() pegavam o
    // valor certo.
    const precoLinhaEl = card.querySelector('.produto-preco-linha');
    const precoOriginalEl = card.querySelector('.produto-preco-original');
    const descontoEl = card.querySelector('.produto-desconto');
    const precoEl = card.querySelector('.produto-preco');
    if (precoEl) {
      if (p.precoOriginal) {
        const desconto = Math.round((1 - p.preco / p.precoOriginal) * 100);
        if (precoLinhaEl) precoLinhaEl.style.visibility = '';
        if (precoOriginalEl) precoOriginalEl.textContent = `R$ ${p.precoOriginal.toFixed(2).replace('.', ',')}`;
        if (descontoEl) descontoEl.textContent = `-${desconto}%`;
      } else if (precoLinhaEl) {
        precoLinhaEl.style.visibility = 'hidden';
      }
      precoEl.textContent = `R$ ${p.preco.toFixed(2).replace('.', ',')}`;
    }

    // Badge do produto (84 SCA, Combo, Kit, "mais vendido"...) -- mesma
    // lição do preço acima: sem sincronizar aqui, um card estático que já
    // nasceu sem badge nunca ganha um se o catálogo passar a ter (e
    // vice-versa, se um dia tirar o badge de algum produto).
    let badgeEl = card.querySelector('.produto-badge');
    if (p.badge) {
      const textoBadge = textoDoBadge(p);
      if (!badgeEl) {
        badgeEl = document.createElement('span');
        badgeEl.className = 'produto-badge';
        card.insertBefore(badgeEl, card.firstChild);
      }
      badgeEl.classList.toggle('badge-sale', textoBadge.toUpperCase() === 'PROMOÇÃO');
      badgeEl.textContent = textoBadge;
      if (p.badge.includes('SCA')) badgeEl.title = t('sca_tooltip');
      else badgeEl.removeAttribute('title');
    } else if (badgeEl) {
      badgeEl.remove();
    }

    // Intensidade -- mesma lição do badge/preço acima.
    let intensidadeEl = card.querySelector('.produto-intensidade');
    if (p.intensidade != null) {
      const novoHtml = intensidadeHtml(p).trim();
      if (intensidadeEl) intensidadeEl.outerHTML = novoHtml;
      else if (descEl) descEl.insertAdjacentHTML('afterend', novoHtml);
    } else if (intensidadeEl) {
      intensidadeEl.remove();
    }

    // Combo da Black: só os 4 combos que já existem (badge "Combo" no
    // catálogo), não todo item de "kits" -- pedido do dono, não inventar
    // combo novo. Reavaliado toda vez que renderProducts() roda de novo
    // (troca de idioma, atualização por minuto da Black), então liga/desliga
    // sozinho junto com o resto da promoção.
    const ehComboBlack = p.badge === 'Combo';
    const badgeBlackEl = card.querySelector('.produto-badge-black');
    const kitInfoEl = card.querySelector('.produto-kit-black-info');
    const beneficio = ehComboBlack ? blackFridayBeneficiosPara(p.preco) : null;
    if (beneficio) {
      card.style.order = '-1'; // sobe pro topo da vitrine (grid: order funciona igual flex)
      if (badgeBlackEl) { badgeBlackEl.hidden = false; badgeBlackEl.textContent = t('black_badge'); }
      if (kitInfoEl) {
        kitInfoEl.hidden = false;
        if (beneficio.copo && beneficio.freteGratis) {
          kitInfoEl.textContent = t('black_kit_ambos');
        } else if (beneficio.freteGratis) {
          kitInfoEl.textContent = t('black_kit_frete');
        } else if (beneficio.copo) {
          kitInfoEl.textContent = t('black_kit_copo');
        } else {
          const falta = Math.max(0, BLACK_FRIDAY_CONFIG.minimoCopo - p.preco).toFixed(2).replace('.', ',');
          kitInfoEl.textContent = t('black_kit_falta', { falta });
        }
      }
    } else {
      card.style.order = '';
      if (badgeBlackEl) badgeBlackEl.hidden = true;
      if (kitInfoEl) kitInfoEl.hidden = true;
    }
  });

  const buscaVaziaEl = document.getElementById('produtosBuscaVazia');
  if (buscaVaziaEl) buscaVaziaEl.hidden = items.length > 0;

  // Aba "Todos" vira carrossel horizontal (sem crescer a altura da página
  // com o catálogo); ao pesquisar ou filtrar por categoria, continua grid
  // normal -- categoria tem poucos itens e busca precisa mostrar tudo que
  // bateu de forma clara, não rolando escondido.
  const mostrarCarrossel = activeFilter === 'todos' && !buscaNormalizada;
  grid.classList.toggle('modo-carrossel', mostrarCarrossel);
  const setaPrev = document.getElementById('carrosselPrev');
  const setaNext = document.getElementById('carrosselNext');
  if (setaPrev) setaPrev.hidden = !mostrarCarrossel;
  if (setaNext) setaNext.hidden = !mostrarCarrossel;
  if (mostrarCarrossel && modoCarrosselAnterior !== mostrarCarrossel) grid.scrollLeft = 0;
  modoCarrosselAnterior = mostrarCarrossel;
}

// Setas do carrossel da vitrine (aba "Todos") -- rola pela largura de um
// card mais o espaçamento, lido do primeiro card visível em vez de um valor
// fixo, pra acompanhar o tamanho que o card tem em cada breakpoint.
(function configurarSetasCarrossel() {
  const grid = document.getElementById('produtosGrid');
  const setaPrev = document.getElementById('carrosselPrev');
  const setaNext = document.getElementById('carrosselNext');
  if (!grid || !setaPrev || !setaNext) return;
  function passo() {
    const card = grid.querySelector('.produto-card:not([hidden])');
    return card ? card.getBoundingClientRect().width + 20 : 250;
  }
  setaPrev.addEventListener('click', () => grid.scrollBy({ left: -passo() * 2, behavior: 'smooth' }));
  setaNext.addEventListener('click', () => grid.scrollBy({ left: passo() * 2, behavior: 'smooth' }));
})();

document.addEventListener('click', (e) => {
  // Fecha qualquer dropdown de categoria aberto que não seja o que acabou de
  // ser clicado -- sem isso, num toque (sem hover) o menu ficava aberto pra
  // sempre depois de abrir, mesmo clicando em outro lugar da página.
  const itemClicado = e.target.closest('.category-item');
  document.querySelectorAll('.category-item.open').forEach((item) => {
    if (item !== itemClicado) item.classList.remove('open');
  });

  const addBtn = e.target.closest('[data-add]');
  if (addBtn) {
    Cart.add(addBtn.dataset.add);
    openCart();
    return;
  }
  // Gatilho do mega menu (ex: "Acessórios ▾") -- em tela sem hover (celular)
  // o primeiro toque só abre a lista de produtos da categoria embaixo, não
  // navega ainda; só um segundo toque no mesmo link (já aberto) navega de
  // verdade. Em tela com mouse o hover já mostra o dropdown, então o clique
  // sempre navega direto (comportamento de link normal).
  const trigger = e.target.closest('.category-trigger');
  if (trigger) {
    const item = trigger.closest('.category-item');
    const temHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (item && item.classList.contains('has-dropdown') && !temHover && !item.classList.contains('open')) {
      e.preventDefault();
      item.classList.add('open');
      return;
    }
  }
  const filterEl = e.target.closest('[data-filter]');
  if (filterEl) {
    activeFilter = filterEl.dataset.filter;
    renderFilterPills();
    renderProducts();
    // Link de produto específico do dropdown (ex: "Copo 350ml"
    // dentro de "Acessórios") -- já estando na home, rola até o card em vez
    // de deixar o navegador pular sem transição (e sem o destaque visual).
    if (filterEl.dataset.produto && document.getElementById('produtosGrid')) {
      e.preventDefault();
      destacarProduto(filterEl.dataset.produto);
    }
    return;
  }
  const galleryEl = e.target.closest('[data-gallery]');
  if (galleryEl) {
    const product = PRODUCTS.find(p => p.id === galleryEl.dataset.gallery);
    if (product) {
      Lightbox.open(imagensAtuais(product), nomeProduto(product));
      if (window.gtag) {
        gtag('event', 'view_item', {
          currency: 'BRL',
          value: product.preco,
          items: [{ item_id: product.id, item_name: product.nome, price: product.preco }]
        });
      }
      if (window.fbq) {
        fbq('track', 'ViewContent', {
          content_ids: [product.id],
          content_name: product.nome,
          content_type: 'product',
          num_items: 1,
          currency: 'BRL',
          value: product.preco
        });
      }
    }
  }
});

// Galeria em tela cheia: clique na foto do produto abre, arraste/setas navegam entre as imagens.
const Lightbox = (() => {
  const el = document.getElementById('lightbox');
  const track = document.getElementById('lightboxTrack');
  const dotsEl = document.getElementById('lightboxDots');
  let images = [];
  let index = 0;
  let startX = 0;
  let dragging = false;

  function render() {
    track.style.transform = `translateX(${-index * 100}%)`;
    [...dotsEl.children].forEach((d, i) => d.classList.toggle('active', i === index));
  }

  function open(imgs, alt, startIndex) {
    images = imgs;
    // startIndex deixa abrir já na imagem que o visitante estava vendo (ex.:
    // clicou na foto principal da página de produto mostrando o laudo) em
    // vez de sempre voltar pra primeira imagem da galeria.
    index = (startIndex >= 0 && startIndex < imgs.length) ? startIndex : 0;
    // "alt" aceita string única (catálogo da home: mesmo produto em todas as
    // fotos, nome genérico serve pra qualquer uma) ou um array com um alt
    // por imagem (páginas de produto: a 2ª foto pode ser o laudo sensorial,
    // por exemplo, e merece um alt diferente da foto do produto).
    const alts = Array.isArray(alt) ? alt : images.map(() => alt);
    track.innerHTML = images.map((src, i) => `<div class="lightbox-slide"><img src="${escapeHtml(src)}" alt="${escapeHtml(alts[i] || '')}"></div>`).join('');
    dotsEl.innerHTML = images.map((_, i) => `<span class="lightbox-dot"></span>`).join('');
    dotsEl.style.display = images.length > 1 ? 'flex' : 'none';
    el.classList.add('open');
    render();
  }

  function close() { el.classList.remove('open'); }
  function next() { if (index < images.length - 1) { index++; render(); } }
  function prev() { if (index > 0) { index--; render(); } }

  document.getElementById('lightboxClose').addEventListener('click', close);
  document.getElementById('lightboxNext').addEventListener('click', next);
  document.getElementById('lightboxPrev').addEventListener('click', prev);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  document.addEventListener('keydown', (e) => {
    if (!el.classList.contains('open')) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') next();
    if (e.key === 'ArrowLeft') prev();
  });

  track.addEventListener('pointerdown', (e) => {
    dragging = true;
    startX = e.clientX;
    track.style.transition = 'none';
  });
  track.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const delta = e.clientX - startX;
    track.style.transform = `translateX(calc(${-index * 100}% + ${delta}px))`;
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    track.style.transition = '';
    const delta = e.clientX - startX;
    if (delta < -60) next();
    else if (delta > 60) prev();
    else render();
  }
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointerleave', (e) => { if (dragging) endDrag(e); });

  return { open };
})();

// Trava o scroll do body por trás de painéis sobrepostos (carrinho, menu
// mobile) — sem isso, no mobile o gesto de rolar dentro do painel rola a
// página por baixo e o navegador pode confundir toques com scroll. Conta
// quantos painéis travaram (não um true/false solto) porque o ícone do
// carrinho continua clicável por baixo do menu mobile aberto: abrir os dois
// ao mesmo tempo chamava isso duas vezes, e na segunda vez window.scrollY já
// lia 0 (o body já estava position:fixed), sobrescrevendo a posição salva
// da primeira travada; fechar só um dos dois já destravava o body de volta
// e jogava a página pro topo antes da pessoa fechar o outro.
let scrollYAntesDoTravamento = 0;
let travamentosDeScrollAtivos = 0;
function travarScrollDoBody() {
  if (travamentosDeScrollAtivos === 0) {
    scrollYAntesDoTravamento = window.scrollY;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollYAntesDoTravamento}px`;
    document.body.style.width = '100%';
  }
  travamentosDeScrollAtivos++;
}
function destravarScrollDoBody() {
  travamentosDeScrollAtivos = Math.max(0, travamentosDeScrollAtivos - 1);
  if (travamentosDeScrollAtivos === 0) {
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.width = '';
    window.scrollTo(0, scrollYAntesDoTravamento);
  }
}

function openCart() {
  document.getElementById('cartDrawer').classList.add('open');
  document.getElementById('cartOverlay').classList.add('open');
  travarScrollDoBody();
  // O popup de cadastro do brinde não pode ficar por cima do carrinho
  // (varredura 31/12/2026 -- no celular ele tapava "Continuar" e "Finalizar
  // compra"). Fecha sozinho sempre que o carrinho abre, de qualquer jeito
  // (botão do topo ou "Quero esse café").
  document.getElementById('popupCadastroOverlay')?.classList.remove('open');
  // Só a primeira abertura por visita -- abrir/fechar o carrinho várias
  // vezes (inclusive navegando entre páginas, já que o carrinho persiste)
  // não deveria contar como vários "entrou no carrinho" no funil.
  // sessionStorage (não variável solta) porque cada página carrega main.js
  // do zero -- ver mesma ideia no popup de cadastro, logo abaixo.
  if (!lerArmazenamento('session', 'funil_carrinho_aberto_enviado')) {
    gravarArmazenamento('session', 'funil_carrinho_aberto_enviado', '1');
    rastrearFunil('funil_carrinho_aberto');
  }
  // CEP restaurado de uma visita anterior (ver restaurarDadosCheckout) só
  // recalcula frete na primeira abertura do carrinho desta visita -- nunca
  // no carregamento da página em si, pra não disparar ViaCEP/calcular-frete
  // sozinho em toda página do site sem a pessoa ter aberto o carrinho.
  // Cart.entrega.cep vazio é o sinal de que ainda não recalculou nesta visita.
  if (!Cart.entrega.cep && document.getElementById('inCep').value) calcularFreteCep();
}
function closeCart() {
  document.getElementById('cartDrawer').classList.remove('open');
  document.getElementById('cartOverlay').classList.remove('open');
  destravarScrollDoBody();
}

// Menu mobile (hambúrguer)
const menuToggle = document.getElementById('menuToggle');
const mainNav = document.getElementById('mainNav');
const siteHeader = document.querySelector('.site-header');
menuToggle.addEventListener('click', () => {
  // A barra de aviso no topo pode ter altura variável (quebra linha em
  // telas estreitas), então a posição do menu é calculada a partir da
  // altura real do cabeçalho, nunca fixa — senão o menu abre por cima do
  // logo e dos ícones em vez de logo abaixo deles.
  mainNav.style.top = `${siteHeader.getBoundingClientRect().bottom}px`;
  const open = mainNav.classList.toggle('open');
  menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) travarScrollDoBody();
  else destravarScrollDoBody();
});
mainNav.addEventListener('click', (e) => {
  if (e.target.tagName !== 'A') return;
  // Categoria com dropdown (ver renderCategoryStrip, agora dentro desse
  // menu no mobile): o primeiro toque só abre a lista de produtos embaixo
  // (mesma regra do handler delegado em document, mais abaixo) -- fechar o
  // menu inteiro nesse toque escondia o dropdown antes dele nem aparecer.
  const item = e.target.closest('.category-item.has-dropdown');
  const temHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (item && !temHover && !item.classList.contains('open')) return;
  // No desktop os links do cabeçalho moram dentro de #mainNav o tempo
  // todo, não só quando o hambúrguer abre -- sem essa checagem, clicar
  // num link (ou clicar com o carrinho aberto, já que ele não bloqueia o
  // menu por baixo) destravava o scroll do body mesmo esse clique nunca
  // tendo travado nada, roubando a trava que de verdade pertencia ao
  // carrinho ainda aberto na tela (ver openCart/closeCart) e deixando a
  // página por baixo rolar livremente.
  const menuEstavaAberto = mainNav.classList.contains('open');
  mainNav.classList.remove('open');
  menuToggle.setAttribute('aria-expanded', 'false');
  if (menuEstavaAberto) destravarScrollDoBody();
});

document.getElementById('cartToggle').addEventListener('click', openCart);
document.getElementById('cartClose').addEventListener('click', closeCart);
document.getElementById('cartOverlay').addEventListener('click', closeCart);

// CNPJ fica escondido até a pessoa pedir -- é opcional (só quem quer nota de
// empresa preenche) e, visível direto, só poluía o formulário pra maioria.
document.getElementById('btnMostrarCnpj').addEventListener('click', () => {
  const campo = document.getElementById('inCnpj');
  campo.hidden = false;
  document.getElementById('btnMostrarCnpj').hidden = true;
  campo.focus();
});

// Cupom de influenciador -- mesma ideia do CNPJ acima: escondido até a
// pessoa pedir, pra não poluir o formulário pra quem não tem nenhum.
document.getElementById('btnMostrarCupom').addEventListener('click', () => {
  const campo = document.getElementById('inCupom');
  campo.hidden = false;
  document.getElementById('btnMostrarCupom').hidden = true;
  campo.focus();
});

// Busca o CEP no ViaCEP e calcula o frete no nosso backend (Melhor Envio).
// Roda tanto no clique do botão (mantido pra quem preferir) quanto sozinho
// assim que o CEP completa 8 dígitos (Black Friday: carrinho/checkout não
// deve exigir clique extra pra avançar -- ver manual do Gustavo).
let freteEmAndamento = false;
async function calcularFreteCep() {
  if (freteEmAndamento) return;
  const cepInput = document.getElementById('inCep');
  const statusEl = document.getElementById('entregaStatus');
  const cep = cepInput.value.replace(/\D/g, '');

  if (cep.length !== 8) {
    statusEl.textContent = t('msg_cep_invalido');
    return;
  }

  freteEmAndamento = true;
  statusEl.textContent = t('msg_calculando_frete');
  Cart.frete = null;

  try {
    const viaCepRes = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    const endereco = await viaCepRes.json();
    if (endereco.erro) throw new Error('CEP não encontrado.');

    const freteRes = await fetch(`${API_BASE}/api/calcular-frete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cep, pesoKg: Cart.totalWeightKg(), subtotal: Cart.totalValue() })
    });
    if (!freteRes.ok) throw new Error('Não foi possível calcular o frete.');
    const frete = await freteRes.json();

    Cart.frete = frete;
    // Zera o valor guardado de "retirada" toda vez que uma cotação nova e de
    // verdade chega -- sem isso, se o carrinho crescesse até o frete ficar
    // genuinamente grátis (sem ser por causa da retirada) enquanto a
    // caixinha ainda estivesse marcada, aplicarRetiradaNoFrete() abaixo não
    // teria como saber que o valor antigo guardado (de antes do carrinho
    // crescer) ficou obsoleto, e esse valor pago errado reaparecia na tela
    // se a pessoa desmarcasse a retirada depois.
    Cart.freteTransportadora = null;
    // Guardado à parte de Cart.frete (que vira null a cada item adicionado/
    // removido, pois o peso muda) — o limite de frete grátis só depende do
    // CEP, não do peso, então continua valendo pra barra de progresso
    // mesmo depois do carrinho mudar, sem precisar recalcular frete de novo.
    Cart.limiteFreteGratis = frete.limiteFreteGratis;
    Cart.entrega = {
      cep: endereco.cep,
      endereco: endereco.logradouro,
      bairro: endereco.bairro,
      cidade: endereco.localidade,
      estado: endereco.uf
    };

    // CEP "único" (cidade pequena, 1 CEP só): o ViaCEP não tem rua nem bairro
    // pra devolver -- antes isso deixava os dois campos vazios E travados
    // (readonly fixo no HTML), sem jeito de a pessoa digitar e o pedido ia
    // sem endereço nenhum. Agora, só quando falta, o campo correspondente
    // fica editável e obrigatório (ver finalizarCheckout) -- cidade/UF
    // sempre vêm do CEP, nunca digitados, então só rua e bairro mudam.
    const inEndereco = document.getElementById('inEndereco');
    const inBairroCidade = document.getElementById('inBairroCidade');
    const semRua = !endereco.logradouro;
    const semBairro = !endereco.bairro;
    inEndereco.readOnly = !semRua;
    inEndereco.value = endereco.logradouro || '';
    inBairroCidade.readOnly = !semBairro;
    if (semBairro) {
      inBairroCidade.value = '';
      inBairroCidade.placeholder = `${t('cart_ph_bairro_cidade')} (${endereco.localidade}/${endereco.uf})`;
    } else {
      inBairroCidade.value = `${endereco.bairro}, ${endereco.localidade}/${endereco.uf}`;
    }
    document.getElementById('enderecoFields').hidden = false;
    // #cartBody tem scroll próprio (ver .cart-body no CSS), separado do
    // scroll da página -- sem isso, Nome/Telefone/Continuar (que acabaram de
    // aparecer) ficavam escondidos abaixo da área visível, sem nenhuma pista
    // de que dava pra rolar mais pra achar eles, e a pessoa travava achando
    // que o formulário tinha acabado no frete. Levar o "Seus dados" pro topo
    // da área visível, não pro centro, é o que garante que os campos E o
    // botão Continuar caibam juntos nos ~430px de altura útil do mobile.
    const secaoSeusDados = document.querySelector('#enderecoFields .cart-secao-divisor');
    if (secaoSeusDados) secaoSeusDados.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Só a primeira vez por visita -- recalcular o mesmo CEP de novo (ou
    // trocar de página com o carrinho aberto) não deveria contar de novo.
    if (!lerArmazenamento('session', 'funil_cep_calculado_enviado')) {
      gravarArmazenamento('session', 'funil_cep_calculado_enviado', '1');
      rastrearFunil('funil_cep_calculado', { cep_uf: endereco.uf });
    }
    const freteTexto = frete.valor === 0 ? t('msg_frete_gratis') : 'R$ ' + frete.valor.toFixed(2).replace('.', ',');
    // Araraquara (CEP 14800-14814): quem entrega é o próprio dono, não a
    // transportadora mais barata que o Melhor Envio cotar (que pra CEP local
    // às vezes volta um prazo de vários dias úteis, sem fazer sentido pra
    // quem está na cidade) -- o dono confirmou "no dia seguinte" (31/12/2026).
    // Só troca o texto mostrado; o valor cobrado (frete.valor) continua o
    // mesmo cotado de verdade, sem mexer em preço nem em frete grátis.
    statusEl.textContent = cepEhAraraquaraFront(cep)
      ? t('msg_frete_resultado_araraquara', { frete: freteTexto })
      : t('msg_frete_resultado', { frete: freteTexto, prazo: frete.prazoDias });

    atualizarOpcaoRetiradaAraraquara(cep);
    aplicarRetiradaNoFrete();
    esconderErroCheckout();
    Cart.render();
  } catch (err) {
    console.error(err);
    statusEl.textContent = t('msg_frete_erro');
    // statusEl (#entregaStatus) fica dentro da etapa 1 -- se esse recálculo
    // automático rodou com a etapa 1 escondida (ver recalcularFreteSeJaTinhaCep
    // em cart.js), essa mensagem some sem o cliente ver, e ele fica preso no
    // aviso genérico "Calcule o frete antes" sem saber que precisa voltar e
    // tentar de novo. mostrarErroCheckout usa #cartAvisoFrete, visível nas
    // duas etapas.
    mostrarErroCheckout(t('msg_frete_erro'));
  } finally {
    freteEmAndamento = false;
  }
}
document.getElementById('btnCalcularFrete').addEventListener('click', calcularFreteCep);
document.getElementById('inCep').addEventListener('input', (e) => {
  const digitos = e.target.value.replace(/\D/g, '');
  if (digitos.length === 8) calcularFreteCep();
});

// Araraquara (CEP 14800-14814, mesma faixa usada no backend pro frete
// regional) continua com entrega normal no próximo dia útil -- o dono pediu
// explicitamente pra NÃO prometer "entrega hoje" (isso era sugestão do
// manual do Gustavo, não decisão dele). Em vez disso, mostra a opção extra
// de retirar no endereço da loja pra quem preferir.
function cepEhAraraquaraFront(cep) {
  const digitos = String(cep || '').replace(/\D/g, '');
  if (digitos.length < 5) return false;
  const prefixo = Number(digitos.slice(0, 5));
  return prefixo >= 14800 && prefixo <= 14814;
}
function atualizarOpcaoRetiradaAraraquara(cep) {
  const containerEl = document.getElementById('cartRetiradaAraraquara');
  const checkboxEl = document.getElementById('inRetiradaAraraquara');
  if (!containerEl || !checkboxEl) return;
  const eAraraquara = cepEhAraraquaraFront(cep);
  containerEl.hidden = !eAraraquara;
  // Saiu de Araraquara (ex.: trocou o CEP) -- desmarca sem restaurar nenhum
  // valor guardado: o frete que acabou de ser cotado pro CEP novo (atribuído
  // em Cart.frete ANTES desta função ser chamada, ver calcularFreteCep) já
  // é o valor real certo, então o que estava guardado de Araraquara teria
  // que ser jogado fora mesmo, nunca reaplicado por cima do valor novo.
  if (!eAraraquara) {
    checkboxEl.checked = false;
    Cart.freteTransportadora = null;
  }
  // O frete pode responder já com a etapa 2 aberta (trocou o CEP e clicou em
  // Continuar logo em seguida) -- sem isso, a retirada era desmarcada aqui e o
  // número ficava obrigatório com o campo ainda escondido.
  atualizarCampoNumero();
}
// Retirada no endereço da loja não tem entrega nenhuma pra fazer -- número e
// complemento não fazem sentido nesse caso, e pedir isso sem precisar travava
// quem não tinha como preencher (não existe "número" da loja pro cliente
// digitar).
function atualizarCampoNumero() {
  const retirada = !!document.getElementById('inRetiradaAraraquara')?.checked;
  document.querySelector('.entrega-row-numero').hidden = retirada;
  return retirada;
}
// Marcar "retirar na loja" zera o frete exibido (o que será cobrado de
// verdade também, já validado de novo no backend) sem precisar recalcular
// nada no Melhor Envio; desmarcar devolve o valor real que já tinha sido
// cotado, sem precisar chamar a API de frete outra vez. Chamada tanto pelo
// clique na caixinha quanto de novo a cada recálculo de frete (o peso pode
// ter mudado desde a última vez que a caixinha foi marcada).
function aplicarRetiradaNoFrete() {
  const checkboxEl = document.getElementById('inRetiradaAraraquara');
  if (!checkboxEl || !Cart.frete) return;
  if (checkboxEl.checked) {
    // Só guarda o valor real se ainda não tiver um guardado -- calcularFreteCep()
    // sempre zera Cart.freteTransportadora quando chega uma cotação nova de
    // verdade, então null aqui significa "isto é o valor real, ainda não
    // zerado por retirada nenhuma". Sem essa checagem, marcar duas vezes
    // seguidas sem desmarcar perderia o valor real debaixo do zero já aplicado.
    if (Cart.freteTransportadora == null) {
      Cart.freteTransportadora = Cart.frete.valor;
    }
    Cart.frete = { ...Cart.frete, valor: 0 };
  } else if (Cart.freteTransportadora != null) {
    Cart.frete = { ...Cart.frete, valor: Cart.freteTransportadora };
    Cart.freteTransportadora = null;
  }
}
document.getElementById('inRetiradaAraraquara').addEventListener('change', () => {
  aplicarRetiradaNoFrete();
  Cart.render();
});

// Validação padrão de CPF (dígitos verificadores) — recusa também sequências
// óbvias tipo "00000000000" que passariam na conta mas nunca são um CPF real.
function cpfValido(cpf) {
  cpf = String(cpf || '').replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  let soma = 0;
  for (let i = 0; i < 9; i++) soma += parseInt(cpf[i], 10) * (10 - i);
  let resto = (soma * 10) % 11;
  if (resto === 10 || resto === 11) resto = 0;
  if (resto !== parseInt(cpf[9], 10)) return false;
  soma = 0;
  for (let i = 0; i < 10; i++) soma += parseInt(cpf[i], 10) * (11 - i);
  resto = (soma * 10) % 11;
  if (resto === 10 || resto === 11) resto = 0;
  return resto === parseInt(cpf[10], 10);
}

// Mesma regra do backend (cnpjValido em regras.js) -- CNPJ é opcional (só
// quem quer nota de empresa preenche), mas sem checar aqui também, um CNPJ
// digitado errado só aparecia como "não foi possível iniciar o pagamento"
// genérico, sem dizer que o problema era o CNPJ (varredura 31/12/2026).
function cnpjValido(cnpj) {
  cnpj = String(cnpj || '').replace(/\D/g, '');
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const calcDigito = (base, pesos) => {
    const soma = pesos.reduce((acc, peso, i) => acc + parseInt(base[i], 10) * peso, 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const digito1 = calcDigito(cnpj, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (digito1 !== parseInt(cnpj[12], 10)) return false;
  const digito2 = calcDigito(cnpj, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return digito2 === parseInt(cnpj[13], 10);
}

// Mesma regra do backend (documentoValido em server.js): CPF só vale com
// dígito verificador certo, mas cliente estrangeiro sem CPF pode digitar o
// passaporte (texto de 5 a 20 caracteres, pode ter letra) -- sem isso aqui
// no site, o backend já aceitava passaporte mas o site barrava antes de
// chegar lá.
function documentoValido(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  if (digitos.length === 11) return cpfValido(digitos);
  const texto = String(valor || '').trim();
  // Passaporte de verdade tem pelo menos uma letra (ex.: "AB123456") -- um
  // texto só de números/pontuação que não bate com CPF (11 dígitos certos)
  // é quase sempre um CPF digitado errado (número faltando ou sobrando),
  // não um passaporte estrangeiro -- aceitar isso calado escondia o erro
  // (varredura 31/12/2026, item 4).
  if (!/[a-zA-Z]/.test(texto)) return false;
  return texto.length >= 5 && texto.length <= 20;
}

// Documento como deve ser mandado pro backend: CPF vira só dígitos (como
// sempre foi), passaporte vai como foi digitado (pode ter letra).
function documentoParaApi(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  return digitos.length === 11 ? digitos : String(valor || '').trim();
}

// Erro de checkout: usa a mesma nota que já avisava "calcule o frete antes"
// (existe em todas as páginas que têm carrinho) em vez de alert(), que trava
// a tela inteira -- reclamação explícita do manual da Black. Foca o campo
// problemático pra pessoa já saber onde corrigir. A flag erroCheckoutAtivo
// avisa Cart.render() (cart.js) pra não pisar nesse aviso enquanto ele
// estiver no ar -- sem ela, qualquer render() disparado por outro motivo
// (troca de idioma, chegada tardia da config da Black) apagava o erro de
// campo sem o problema ter sido corrigido.
let erroCheckoutAtivo = false;
function mostrarErroCheckout(msg, focusId) {
  erroCheckoutAtivo = true;
  const avisoEl = document.getElementById('cartAvisoFrete');
  avisoEl.textContent = msg;
  avisoEl.hidden = false;
  if (focusId) document.getElementById(focusId)?.focus();
  // Cada chamada daqui é um motivo concreto de quem tentou finalizar e não
  // conseguiu (frete não calculado, campo vazio, e-mail/CPF inválido) --
  // isso é o dado que o dono quer pro tráfego pago: onde exatamente a
  // pessoa desiste bem na hora de comprar.
  rastrearFunil('funil_checkout_bloqueado', { campo: focusId || 'desconhecido' });
}

// Marca cada campo do checkout como "preenchido" só na primeira vez que sai
// dele com algum valor -- sem isso (ex: disparar em todo "input") gera um
// evento por letra digitada, inútil pro funil que o dono quer ver.
// sessionStorage (não um Set solto) pela mesma razão do carrinho/CEP acima:
// sobrevive a trocar de página sem contar nome/e-mail/etc. de novo.
function rastrearCampoPreenchidoAoSair(inputId, nomeCampo) {
  const chave = `funil_campo_${nomeCampo}_enviado`;
  document.getElementById(inputId)?.addEventListener('blur', (e) => {
    if (lerArmazenamento('session', chave)) return;
    if (!e.target.value.trim()) return;
    gravarArmazenamento('session', chave, '1');
    rastrearFunil('funil_campo_preenchido', { campo: nomeCampo });
  });
}
rastrearCampoPreenchidoAoSair('inNome', 'nome');
rastrearCampoPreenchidoAoSair('inEmail', 'email');
rastrearCampoPreenchidoAoSair('inTelefone', 'telefone');
rastrearCampoPreenchidoAoSair('inCpf', 'cpf');
rastrearCampoPreenchidoAoSair('inNumero', 'numero');
function esconderErroCheckout() {
  erroCheckoutAtivo = false;
  const avisoEl = document.getElementById('cartAvisoFrete');
  // Só esconde se não for o aviso padrão de "calcule o frete" (esse quem
  // controla é Cart.render(), que sabe se o frete já foi calculado ou não).
  if (Cart.frete) avisoEl.hidden = true;
}

// Checkout em 2 passos (pedido do dono, 10/12/2026 -- o diagnóstico do funil
// mostrou que de quem calcula o frete, quase ninguém chega a preencher
// qualquer campo depois -- ver funil_cep_calculado x funil_campo_preenchido).
// Passo 1 pede só CEP, nome e telefone -- ao avançar, salva um registro de
// "carrinho abandonado" (nome, telefone, CEP, itens) pra IA do WhatsApp
// poder tentar recuperar depois caso a pessoa não finalize a compra; passo 2
// (número, e-mail, CPF) só aparece a partir daí, e o botão "Finalizar
// compra" do rodapé só libera depois que o passo 2 estiver visível (ver
// checkoutBtn.disabled em Cart.render, cart.js).
function salvarCarrinhoAbandonado() {
  // Fire-and-forget de propósito -- isso é só um dado auxiliar pro WhatsApp
  // tentar recuperar depois; uma falha aqui nunca pode travar quem está
  // avançando de verdade pro passo 2 do checkout.
  fetch(`${API_BASE}/api/carrinho-abandonado`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nome: document.getElementById('inNome').value.trim(),
      telefone: document.getElementById('inTelefone').value.trim(),
      cep: Cart.entrega.cep || '',
      itens: Cart.toLineItems(),
      valor: Cart.grandTotal()
    })
  }).catch((err) => console.warn('Não foi possível salvar o carrinho abandonado (não afeta o checkout):', err));
}

document.getElementById('btnContinuarEntrega').addEventListener('click', () => {
  const nome = document.getElementById('inNome').value.trim();
  const telefone = document.getElementById('inTelefone').value.trim();
  if (!nome) { mostrarErroCheckout(t('msg_preencha_step1'), 'inNome'); return; }
  if (telefone.replace(/\D/g, '').length < 10) { mostrarErroCheckout(t('msg_preencha_step1'), 'inTelefone'); return; }
  esconderErroCheckout();
  salvarCarrinhoAbandonado();
  document.getElementById('checkoutPasso1').hidden = true;
  document.getElementById('checkoutPasso2').hidden = false;
  const retirada = atualizarCampoNumero();
  document.getElementById(retirada ? 'inEmail' : 'inNumero').focus();
  Cart.render();
});

document.getElementById('btnVoltarEntrega').addEventListener('click', () => {
  document.getElementById('checkoutPasso2').hidden = true;
  document.getElementById('checkoutPasso1').hidden = false;
  Cart.render();
});

// Guarda o que a pessoa já digitou no checkout (nome, telefone, CEP, número,
// complemento, e-mail, CPF/CNPJ) pra preencher sozinho se ela voltar depois
// -- sem isso, quem caía em falha.html/pendente.html (pagamento recusado ou
// travado) e clicava em "Voltar à loja" tinha que digitar tudo de novo do
// zero, porque Cart.entrega/Cart.cliente só existem em memória e nunca
// sobrevivem a um reload (ver comentário no topo de cart.js). Só os CAMPOS
// DE TEXTO ficam salvos aqui, local no navegador da própria pessoa -- o
// frete em si (preço, prazo) nunca é salvo, continua sendo recalculado do
// zero a cada CEP (calcularFreteCep), igual já era.
const CHECKOUT_DADOS_KEY = 'cafesograos-checkout-dados';
const CAMPOS_CHECKOUT_PERSISTIDOS = ['inNome', 'inTelefone', 'inCep', 'inNumero', 'inComplemento', 'inEmail', 'inCpf', 'inCnpj'];

function salvarDadosCheckout() {
  const dados = {};
  CAMPOS_CHECKOUT_PERSISTIDOS.forEach((id) => {
    dados[id] = document.getElementById(id).value;
  });
  gravarArmazenamento('local', CHECKOUT_DADOS_KEY, JSON.stringify(dados));
}

function restaurarDadosCheckout() {
  const salvo = lerArmazenamento('local', CHECKOUT_DADOS_KEY);
  if (!salvo) return;
  let dados;
  try { dados = JSON.parse(salvo); } catch (err) { return; }
  CAMPOS_CHECKOUT_PERSISTIDOS.forEach((id) => {
    const campo = document.getElementById(id);
    if (campo && !campo.value && dados[id]) campo.value = dados[id];
  });
}

CAMPOS_CHECKOUT_PERSISTIDOS.forEach((id) => {
  document.getElementById(id).addEventListener('input', salvarDadosCheckout);
});
restaurarDadosCheckout();

// CPF: formata ###.###.###-## enquanto a pessoa digita (só quando é só
// número -- cliente estrangeiro digitando passaporte, que pode ter letra,
// fica sem máscara nenhuma, só com o limite de 20 caracteres do próprio
// campo) e mostra um erro logo abaixo do campo ao sair dele (em vez de só
// na hora de finalizar a compra) -- a validação que de fato bloqueia o
// pagamento continua só em finalizarCheckout() (documentoValido), nunca
// duplicada ou trocada aqui.
document.getElementById('inCpf').addEventListener('input', (e) => {
  if (/[a-zA-Z]/.test(e.target.value)) return;
  const digitos = e.target.value.replace(/\D/g, '').slice(0, 11);
  let formatado = digitos;
  if (digitos.length > 9) formatado = `${digitos.slice(0, 3)}.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-${digitos.slice(9)}`;
  else if (digitos.length > 6) formatado = `${digitos.slice(0, 3)}.${digitos.slice(3, 6)}.${digitos.slice(6)}`;
  else if (digitos.length > 3) formatado = `${digitos.slice(0, 3)}.${digitos.slice(3)}`;
  e.target.value = formatado;
});
document.getElementById('inCpf').addEventListener('blur', (e) => {
  const erroEl = document.getElementById('erroInlineCpf');
  const valor = e.target.value.trim();
  if (!valor || documentoValido(valor)) { erroEl.hidden = true; return; }
  erroEl.textContent = t('msg_cpf_invalido');
  erroEl.hidden = false;
});

// Prévia do cupom de influenciador ao sair do campo (mesmo padrão do CPF
// acima) -- GET /api/cupom/:codigo só confere se existe e está ativo, sem
// reservar nada (quem reserva de verdade é finalizarCheckout). Sem isso, um
// cupom certo só mostrava o desconto depois do redirect pro pagamento, e
// parecia que tinha sido ignorado. Não repete a checagem de "já usado nesse
// CPF" (só em finalizarCheckout) -- aqui o CPF pode nem ter sido digitado
// ainda, e essa checagem reflete reserva real de pedido.
document.getElementById('inCupom').addEventListener('input', () => {
  document.getElementById('cupomStatus').hidden = true;
});
document.getElementById('inCupom').addEventListener('blur', async (e) => {
  const statusEl = document.getElementById('cupomStatus');
  const valor = e.target.value.trim();
  if (!valor) { statusEl.hidden = true; return; }
  try {
    const res = await fetch(`${API_BASE}/api/cupom/${encodeURIComponent(valor)}`);
    const data = await res.json();
    if (data.valido) {
      statusEl.className = 'cart-campo-sucesso';
      statusEl.textContent = t('msg_cupom_aplicado', { percent: data.descontoPercent });
    } else {
      statusEl.className = 'cart-campo-erro';
      statusEl.textContent = t('msg_cupom_invalido');
    }
    statusEl.hidden = false;
    // Mesmo motivo do scrollIntoView em calcularFreteCep acima -- #cartBody
    // tem scroll próprio, e com CNPJ/cupom/vários campos abertos ao mesmo
    // tempo essa mensagem nascia bem na borda da área visível (às vezes só
    // alguns pixels abaixo), sem nenhum sinal de que dava pra rolar pra vê-la.
    statusEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    // Falha de rede na prévia não deve travar nada -- o erro de verdade,
    // se houver, ainda é pego em finalizarCheckout().
    statusEl.hidden = true;
  }
});

let checkoutEmAndamento = false;
document.getElementById('checkoutBtn').addEventListener('click', async () => {
  // Clique duplo rodava a validação duas vezes antes do botão desabilitar
  // (só desabilita depois de validar) -- sem essa trava, um campo faltando
  // contava duas vezes no funil pro mesmo clique.
  if (checkoutEmAndamento) return;
  checkoutEmAndamento = true;
  try {
    await finalizarCheckout();
  } finally {
    checkoutEmAndamento = false;
  }
});

async function finalizarCheckout() {
  const btn = document.getElementById('checkoutBtn');

  const nome = document.getElementById('inNome').value.trim();
  const email = document.getElementById('inEmail').value.trim();
  const telefone = document.getElementById('inTelefone').value.trim();
  const documentoBruto = document.getElementById('inCpf').value.trim();
  const cnpj = document.getElementById('inCnpj').value.replace(/\D/g, '');
  const cupom = document.getElementById('inCupom').value.trim();
  const numero = document.getElementById('inNumero').value.trim();
  const complemento = document.getElementById('inComplemento').value.trim();
  const retiradaCheckbox = document.getElementById('inRetiradaAraraquara');
  const retirada = !!(retiradaCheckbox && retiradaCheckbox.checked);

  if (!Cart.frete) {
    mostrarErroCheckout(t('msg_calcule_frete_antes'), 'inCep');
    return;
  }
  // Na retirada o campo de número nem aparece, então o aviso também não pode
  // falar dele. A ordem segue a da tela: o foco vai pro primeiro campo vazio.
  const msgPreencha = t(retirada ? 'msg_preencha_dados_retirada' : 'msg_preencha_dados');
  if (!nome) { mostrarErroCheckout(msgPreencha, 'inNome'); return; }
  if (!retirada && !numero) { mostrarErroCheckout(msgPreencha, 'inNumero'); return; }
  // Rua/bairro só viram campo obrigatório quando o ViaCEP não devolveu nada
  // pra preencher sozinho (CEP "único", cidade pequena) -- nesse caso o
  // campo fica editável (ver calcularFreteCep) e precisa de algo digitado
  // pra entregar, exceto em retirada na loja, que não tem entrega nenhuma.
  const inEndereco = document.getElementById('inEndereco');
  const inBairroCidade = document.getElementById('inBairroCidade');
  if (!retirada && !inEndereco.readOnly && !inEndereco.value.trim()) {
    mostrarErroCheckout(msgPreencha, 'inEndereco');
    return;
  }
  if (!retirada && !inBairroCidade.readOnly && !inBairroCidade.value.trim()) {
    mostrarErroCheckout(msgPreencha, 'inBairroCidade');
    return;
  }
  // O que a pessoa digitou nesses dois campos nunca chegava no pedido --
  // Cart.entrega só guardava o que o ViaCEP devolveu, nunca o que foi
  // editado na tela. Só sobrescreve quando o campo estava editável (senão o
  // valor já é o mesmo do ViaCEP de qualquer jeito).
  if (!inEndereco.readOnly) Cart.entrega.endereco = inEndereco.value.trim();
  if (!inBairroCidade.readOnly) Cart.entrega.bairro = inBairroCidade.value.trim();
  if (!email) { mostrarErroCheckout(msgPreencha, 'inEmail'); return; }
  if (!documentoBruto) { mostrarErroCheckout(msgPreencha, 'inCpf'); return; }
  // O type="email" do navegador aceita endereço sem ponto no domínio (ex.:
  // "nome@hotmailcom") — já vazou pedido aprovado com e-mail assim, cujo
  // envio (confirmação + rastreio) falhou silenciosamente pro cliente nunca
  // saber. Essa checagem extra exige pelo menos um ponto depois do @.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    mostrarErroCheckout(t('msg_email_invalido'), 'inEmail');
    return;
  }
  if (!documentoValido(documentoBruto)) {
    mostrarErroCheckout(t('msg_cpf_invalido'), 'inCpf');
    return;
  }
  if (cnpj && !cnpjValido(cnpj)) {
    document.getElementById('inCnpj').hidden = false;
    document.getElementById('btnMostrarCnpj').hidden = true;
    mostrarErroCheckout(t('msg_cnpj_invalido'), 'inCnpj');
    return;
  }
  esconderErroCheckout();

  if (window.gtag) {
    gtag('event', 'begin_checkout', {
      currency: 'BRL',
      value: Cart.grandTotal(),
      items: Cart.toLineItems().map((i) => ({ item_id: i.id, item_name: i.title, price: i.unit_price, quantity: i.quantity }))
    });
  }
  if (window.fbq) {
    const lineItems = Cart.toLineItems();
    fbq('track', 'InitiateCheckout', {
      content_ids: lineItems.map((i) => i.id),
      content_type: 'product',
      contents: lineItems.map((i) => ({ id: i.id, quantity: i.quantity })),
      currency: 'BRL',
      value: Cart.grandTotal(),
      num_items: lineItems.reduce((sum, i) => sum + i.quantity, 0)
    });
  }

  btn.disabled = true;
  btn.textContent = t('msg_processando');
  try {
    const { fbp, fbc, utm } = dadosMetaParaCheckout();
    const res = await fetch(`${API_BASE}/api/create-preference`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: Cart.toLineItems(),
        frete: Cart.frete.valor,
        cliente: { nome, email, telefone, cpf: documentoParaApi(documentoBruto), cnpj },
        entrega: { ...Cart.entrega, numero, complemento, retirada },
        cupom,
        fbp,
        fbc,
        utm
      })
    });
    if (!res.ok) {
      // Cupom inválido/já usado manda um erro específico (campo: 'cupom',
      // codigo: 'cupom_invalido'|'cupom_usado') -- sem isso, a pessoa só via
      // "erro ao processar pagamento" sem nenhuma pista do que digitou errado.
      // O texto mostrado vem sempre do t() local (nunca o "error" cru da
      // resposta), pra não vazar uma frase só em português pra quem usa o
      // site em outro idioma.
      const dadosErro = await res.json().catch(() => null);
      const erro = new Error('Falha ao criar pagamento');
      erro.campo = dadosErro?.campo;
      erro.codigo = dadosErro?.codigo;
      throw erro;
    }
    const data = await res.json();
    window.location.href = data.init_point; // redireciona pro checkout da InfinitePay
  } catch (err) {
    if (err.campo === 'cupom') {
      document.getElementById('btnMostrarCupom').hidden = true;
      document.getElementById('inCupom').hidden = false;
      mostrarErroCheckout(t(err.codigo === 'cupom_usado' ? 'msg_cupom_ja_usado' : 'msg_cupom_invalido'), 'inCupom');
    } else if (err.campo === 'cnpj') {
      // Rede de segurança -- a checagem de cnpjValido() antes do fetch já
      // pega isso antes de chegar aqui; isso só cobre o servidor recusar por
      // outro motivo (ex.: JS desatualizado em cache).
      document.getElementById('btnMostrarCnpj').hidden = true;
      document.getElementById('inCnpj').hidden = false;
      mostrarErroCheckout(t('msg_cnpj_invalido'), 'inCnpj');
    } else {
      alert(t('msg_pagamento_erro'));
    }
    console.error(err);
    btn.disabled = false;
    btn.textContent = t('cart_checkout_btn');
  }
}

// Busca o catálogo real no backend (fonte da verdade); se falhar, segue com
// o catálogo local de js/products.js pra loja não ficar fora do ar.
async function carregarCatalogo() {
  let catalogoReal = false;
  try {
    const res = await fetch(`${API_BASE}/api/produtos`);
    if (!res.ok) throw new Error('Falha ao buscar catálogo');
    const data = await res.json();
    if (Array.isArray(data.categories) && data.categories.length) CATEGORIES = data.categories;
    if (Array.isArray(data.products) && data.products.length) {
      PRODUCTS = data.products;
      catalogoReal = true;
    }
  } catch (err) {
    console.error('Não foi possível carregar o catálogo do servidor, usando catálogo local.', err);
  }
  // Só limpa item fantasma do carrinho (produto fora de linha) com o
  // catálogo de verdade em mãos -- ver removerItensForaDeLinha em cart.js.
  if (catalogoReal) Cart.removerItensForaDeLinha();
  // Categoria vinda de outra página (ex.: index.html?categoria=drip#produtos,
  // gerado por renderCategoryStrip) -- só aplica se for uma categoria real.
  const categoriaUrl = new URLSearchParams(location.search).get('categoria');
  if (categoriaUrl && CATEGORIES.some((c) => c.id === categoriaUrl)) activeFilter = categoriaUrl;
  renderCategoryStrip();
  ajustarPosicaoCategoryStrip();
  renderFilterPills();
  renderProducts();
  // Produto específico vindo de outra página pelo menu de categorias (ex.:
  // index.html?categoria=acessorios#produto-copo-termico-350) -- o navegador
  // só tenta pular sozinho pra esse #hash uma vez, antes do card existir no
  // DOM (ele só é criado/revelado pelo renderProducts() logo acima), então
  // sem isso o link nunca rolava até o produto certo.
  if (location.hash.startsWith('#produto-')) {
    destacarProduto(decodeURIComponent(location.hash.slice('#produto-'.length)));
  }
  Cart.render();
  injetarSchemaProdutos();
  // Avisa páginas de ficha de produto (ex.: drip-coffee.html) que o catálogo
  // real acabou de chegar da API -- sem isso, uma página que lê preço/peso
  // direto de PRODUCTS no carregamento mostraria o valor do catálogo de
  // emergência (js/products.js, só atualizado de vez em quando) até a
  // pessoa trocar de idioma ou interagir com algo que re-renderize.
  if (typeof window.onCatalogLoaded === 'function') window.onCatalogLoaded();
}

// Dados estruturados (Schema.org) pros produtos, pra buscadores poderem
// mostrar preço/disponibilidade no resultado de busca. Gerado a partir do
// catálogo que acabou de carregar (nunca hardcoded) pra nunca ficar
// desatualizado quando preço/produto mudar. Sem página própria por produto
// o Google não cria um rich result separado pra cada um, mas os dados ficam
// corretos e disponíveis mesmo assim.
function injetarSchemaProdutos() {
  const anterior = document.getElementById('schema-produtos');
  if (anterior) anterior.remove();

  const graph = PRODUCTS.map((p) => ({
    '@type': 'Product',
    name: p.nome,
    description: p.descricao,
    image: `${location.origin}/${imagemAtual(p)}`,
    sku: p.id,
    brand: { '@type': 'Brand', name: 'Café Só Grãos' },
    offers: {
      '@type': 'Offer',
      url: `${location.origin}/#produtos`,
      priceCurrency: 'BRL',
      price: Number(p.preco).toFixed(2),
      availability: 'https://schema.org/InStock'
    }
  }));

  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.id = 'schema-produtos';
  script.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
  document.head.appendChild(script);
}

carregarCatalogo();

// Avaliações de clientes: seleção de estrelas, envio (fica pendente até aprovação) e listagem das aprovadas.
(function avaliacoesInit() {
  const estrelasEl = document.getElementById('avEstrelas');
  const form = document.getElementById('formAvaliacao');
  const statusEl = document.getElementById('avaliacaoStatus');
  const grid = document.getElementById('avaliacoesGrid');
  if (!form) return;

  let notaSelecionada = 0;
  let ultimasAvaliacoes = [];

  function renderEstrelas() {
    [...estrelasEl.children].forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.nota) <= notaSelecionada);
    });
  }

  estrelasEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-nota]');
    if (!btn) return;
    notaSelecionada = Number(btn.dataset.nota);
    renderEstrelas();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('avNome').value.trim();
    const produto = document.getElementById('avProduto').value;
    const comentario = document.getElementById('avComentario').value.trim();

    if (!nome || !produto || !notaSelecionada) {
      statusEl.textContent = t('av_msg_preencha');
      return;
    }

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    statusEl.textContent = t('av_msg_enviando');

    try {
      const res = await fetch(`${API_BASE}/api/avaliacoes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome, produto, nota: notaSelecionada, comentario })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao enviar avaliação');

      statusEl.textContent = t('av_msg_sucesso');
      form.reset();
      notaSelecionada = 0;
      renderEstrelas();
    } catch (err) {
      console.error(err);
      statusEl.textContent = t('av_msg_erro');
    } finally {
      btn.disabled = false;
    }
  });

  // "Comprou: Tradicional" etc. — o valor vem gravado em português (é o
  // mesmo texto validado no backend), só a legenda exibida é traduzida.
  // "Gourmet" não tem mais chave de tradução (linha descontinuada) — quem já
  // tinha avaliação marcada com ela continua mostrando o texto "Gourmet" (o
  // valor cru salvo no banco), só não traduz pros outros idiomas.
  const CHAVE_LINHA = { Tradicional: 'av_opt_tradicional', Especial: 'av_opt_especial', 'Drip Coffee': 'av_opt_drip' };

  function renderAvaliacoes() {
    if (!ultimasAvaliacoes.length) return;
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    grid.innerHTML = ultimasAvaliacoes.map((a) => `
      <div class="avaliacao-card">
        <div class="avaliacao-estrelas-view">${'★'.repeat(a.rating)}${'☆'.repeat(5 - a.rating)}</div>
        ${a.product_line ? `<span class="avaliacao-produto">${t('av_comprou')}: ${esc(CHAVE_LINHA[a.product_line] ? t(CHAVE_LINHA[a.product_line]) : a.product_line)}</span>` : ''}
        ${a.comment ? `<p>"${esc(a.comment)}"</p>` : ''}
        <span class="avaliacao-autor">${esc(a.customer_name)}</span>
      </div>
    `).join('');
  }

  async function carregarAvaliacoes() {
    try {
      const res = await fetch(`${API_BASE}/api/avaliacoes`);
      if (!res.ok) throw new Error('Falha ao buscar avaliações');
      const avaliacoes = await res.json();
      if (!Array.isArray(avaliacoes) || !avaliacoes.length) return;
      ultimasAvaliacoes = avaliacoes;
      renderAvaliacoes();
    } catch (err) {
      console.error('Não foi possível carregar as avaliações.', err);
    }
  }

  carregarAvaliacoes();
  window.renderAvaliacoesNoIdioma = renderAvaliacoes;
})();

// Formulário "avise-me": captura contato de quem ainda não comprou, pra
// reengajar depois com novidade de torra ou promoção.
(function novidadesInit() {
  const form = document.getElementById('formNovidades');
  const statusEl = document.getElementById('novidadesStatus');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('ndNome').value.trim();
    const email = document.getElementById('ndEmail').value.trim();
    const telefone = document.getElementById('ndWhatsapp').value.trim();

    if (!email) {
      statusEl.textContent = t('nd_msg_preencha_email');
      return;
    }

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    statusEl.textContent = t('nd_msg_enviando');

    try {
      const res = await fetch(`${API_BASE}/api/newsletter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome, email, telefone })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao salvar contato');

      statusEl.textContent = t('nd_msg_sucesso');
      form.reset();
    } catch (err) {
      console.error(err);
      statusEl.textContent = t('nd_msg_erro');
    } finally {
      btn.disabled = false;
    }
  });
})();

// Popup de cadastro (nome + telefone) na entrada do site: quem se cadastra
// aqui ganha 2 Drip Coffee de brinde (em vez de 1) na primeira compra. Só
// marca como "já cadastrado" (nunca mais aparece) depois de um cadastro com
// sucesso. Fechar com o X (ou clicar fora) só dispensa pra essa visita,
// reaparece na próxima — mas "essa visita" cruza várias páginas (cada
// clique em um link recarrega a página do zero), então sem guardar isso em
// algum lugar entre páginas ele reaparecia a cada navegação. sessionStorage
// resolve: dura enquanto a aba ficar aberta, zera numa visita nova de
// verdade (fechar a aba/reabrir o site).
(function popupCadastroInit() {
  const overlay = document.getElementById('popupCadastroOverlay');
  const closeBtn = document.getElementById('popupCadastroClose');
  const form = document.getElementById('formPopupCadastro');
  const statusEl = document.getElementById('popupCadastroStatus');
  if (!overlay || !form) return;

  const CADASTRADO_KEY = 'cafesograos-cadastro-popup';
  const JA_MOSTROU_SESSAO_KEY = 'cafesograos-popup-mostrou-sessao';

  function fechar() {
    overlay.classList.remove('open');
  }

  // Não tem mais fundo escurecendo a página (ver .popup-cadastro-overlay no
  // CSS) pra fechar clicando fora -- o cartão é pequeno e flutua num canto,
  // então só o X fecha.
  closeBtn.addEventListener('click', fechar);

  // No celular ele nasce recolhido (só título + X, ver CSS) pra nunca cobrir
  // o botão de compra -- tocar no cartão abre a oferta completa. No
  // computador o CSS recolhido não se aplica, então isso não muda nada lá.
  const card = overlay.querySelector('.popup-cadastro');
  card?.addEventListener('click', (e) => {
    if (overlay.classList.contains('expandido')) return;
    if (e.target.closest('.popup-cadastro-close')) return;
    overlay.classList.add('expandido');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('popupNome').value.trim();
    const telefone = document.getElementById('popupTelefone').value.trim();

    if (!nome || telefone.replace(/\D/g, '').length < 10) {
      statusEl.textContent = t('popup_cadastro_msg_preencha');
      return;
    }

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    statusEl.textContent = t('popup_cadastro_msg_enviando');

    try {
      const res = await fetch(`${API_BASE}/api/cadastro-popup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome, telefone })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao cadastrar');

      gravarArmazenamento('local', CADASTRADO_KEY, '1');
      statusEl.textContent = t('popup_cadastro_msg_sucesso');
      setTimeout(fechar, 2000);
    } catch (err) {
      console.error(err);
      statusEl.textContent = t('popup_cadastro_msg_erro');
      btn.disabled = false;
    }
  });

  // Atraso maior (6s) pra pessoa ver a página antes do popup -- 1.2s
  // (valor antigo) competia direto com a primeira impressão: quem acabou
  // de chegar de um anúncio via o formulário antes de ler a headline.
  // Marca "já mostrou nessa sessão" no instante que abre -- não só quando
  // fecha -- pra nunca reaparecer de novo navegando pra outra página, nem
  // que a pessoa saia sem interagir com o popup.
  // Não mostra na página do quiz ("Qual café é o seu?") -- lá a pessoa já
  // clicou pra fazer algo interativo, interromper com outro formulário por
  // cima anula o propósito de ter o quiz.
  const ehPaginaDoQuiz = location.pathname.endsWith('/qual-cafe-escolher.html');
  if (!ehPaginaDoQuiz && !lerArmazenamento('local', CADASTRADO_KEY) && !lerArmazenamento('session', JA_MOSTROU_SESSAO_KEY)) {
    setTimeout(() => {
      // Esse popup oferece o brinde de boas-vindas (Drip Coffee + cashback),
      // que fica pausado durante a Black pra não confundir com o copo/frete
      // grátis da promoção (decisão do dono, 26/11/2026) -- espera a config
      // da Black chegar antes de decidir (ela já começou a carregar lá em
      // cima, então aqui isso quase nunca significa esperar de verdade).
      freteGratisConfigPronta.then(() => {
        if (blackFridayAtiva()) return;
        // Nunca aparece com o carrinho já aberto (varredura 31/12/2026).
        if (document.getElementById('cartDrawer')?.classList.contains('open')) return;
        overlay.classList.add('open');
        gravarArmazenamento('session', JA_MOSTROU_SESSAO_KEY, '1');
      });
    }, 6000);
  }
})();

// Quando o idioma muda, redesenha tudo que foi montado dinamicamente em JS
// (o data-i18n cuida sozinho do texto estático do HTML).
window.onLanguageChange = function () {
  renderCategoryStrip();
  renderFilterPills();
  renderProducts();
  Cart.render();
  atualizarAnnounceBar();
  atualizarFreteDica();
  atualizarAraraquaraSubtitle();
  // Sem isso, o título/texto do banner (e os rótulos "dia/h/min/seg" da
  // contagem) só atualizavam no próximo tick do setInterval de 1s -- até lá
  // ficava com o idioma antigo, destoando do resto da página que já tinha
  // mudado na hora.
  if (document.getElementById('bannerBlackFriday')) atualizarBannerBlackFriday();
  if (typeof window.renderAvaliacoesNoIdioma === 'function') window.renderAvaliacoesNoIdioma();
  // Sem isso, o hero de Natal (ver atualizarNatal() mais acima) voltava pro
  // texto normal ao trocar de idioma -- aplicarTraducoes() já reescreve o
  // h1/eyebrow/etc. antes daqui, então sem essa chamada o idioma novo nunca
  // recebia a versão de Natal daquele texto.
  atualizarNatal();
};

// Degradê do hero: em vez de um degradê já pronto parado num pedaço fixo da
// foto, o véu laranja (.hero::after, que nasce com opacity 0 no CSS) vai
// ficando mais opaco ao vivo conforme a pessoa rola a página — a foto some
// aos poucos e o laranja entra, terminando 100% opaco bem na hora em que o
// hero sai de cena e a vitrine de produtos (que já é laranja sólido) assume.
(function () {
  const hero = document.querySelector('.hero');
  if (!hero) return;

  function atualizarVeuHero() {
    const alturaHero = hero.offsetHeight || 1;
    const progresso = Math.min(1, Math.max(0, window.scrollY / alturaHero));
    hero.style.setProperty('--veu-opacity', progresso);
  }

  window.addEventListener('scroll', atualizarVeuHero, { passive: true });
  window.addEventListener('resize', atualizarVeuHero);
  atualizarVeuHero();
})();

// Degradê de fundo: a vitrine de produtos (.produtos) já nasce 100% laranja
// logo após o hero — sem espaço antes dela pra fazer o laranja "crescer".
// Em vez disso, o degradê acontece DEPOIS: a cor vai esmaecendo do laranja
// cheio (encostando no fim da vitrine) de volta pro branco, conforme a
// página desce pelas seções seguintes (origem, destaques, objeções, linhas)
// — suaviza o corte seco laranja→branco em vez de um salto abrupto.
// Pinta o background-color direto nas seções via inline style (prioridade
// maior que o CSS, então não precisa remover o background padrão de cada
// uma — se o JS falhar, cada seção some pro fundo estático de sempre).
(function () {
  const secoesDegrade = document.querySelectorAll('.origem, .destaques, .objecoes, .linhas');
  const produtosEl = document.querySelector('.produtos');
  const ultimaSecao = secoesDegrade[secoesDegrade.length - 1];
  if (!secoesDegrade.length || !produtosEl || !ultimaSecao) return;

  const BRANCO = [255, 255, 255];
  const LARANJA = [214, 107, 62]; // --laranja (#D66B3E)

  function atualizarDegrade() {
    const inicio = produtosEl.offsetTop + produtosEl.offsetHeight;
    const fim = ultimaSecao.offsetTop + ultimaSecao.offsetHeight;
    const progresso = fim > inicio
      ? Math.min(1, Math.max(0, (window.scrollY - inicio) / (fim - inicio)))
      : 0;
    const [r, g, b] = LARANJA.map((c, i) => Math.round(c + (BRANCO[i] - c) * progresso));
    const cor = `rgb(${r}, ${g}, ${b})`;
    secoesDegrade.forEach((el) => { el.style.backgroundColor = cor; });
  }

  window.addEventListener('scroll', atualizarDegrade, { passive: true });
  window.addEventListener('resize', atualizarDegrade);
  atualizarDegrade();
})();

// Botão flutuante do WhatsApp: no celular ele é fixo na tela e o conteúdo
// passa por baixo dele ao rolar — às vezes um botão da página (o "+" de
// abrir pergunta nas Perguntas Frequentes, por exemplo) acaba bem atrás
// dele, e o toque vai pro WhatsApp em vez do botão de baixo. Enquanto a
// pessoa está rolando, o botão some (.rolando, no CSS); quando a rolagem
// para, só volta se não tiver nenhum link/botão da página embaixo dele —
// se tiver, continua escondido até a próxima rolagem tirar esse elemento
// dali, pra nunca sobrepor um controle que dá pra tocar.
(function () {
  const botao = document.querySelector('.whatsapp-float');
  if (!botao) return;

  let temporizador = null;

  function haControleEmbaixo() {
    const r = botao.getBoundingClientRect();
    const pontos = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + 4, r.top + 4],
      [r.right - 4, r.top + 4],
      [r.left + 4, r.bottom - 4],
    ];
    return pontos.some(([x, y]) => document
      .elementsFromPoint(x, y)
      .some((el) => el !== botao && !botao.contains(el) && el.closest('a, button, summary')));
  }

  function aoRolar() {
    if (window.innerWidth > 800) return; // só é fixo nesse canto no celular
    botao.classList.add('rolando');
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      if (!haControleEmbaixo()) botao.classList.remove('rolando');
    }, 400);
  }

  window.addEventListener('scroll', aoRolar, { passive: true });
})();
