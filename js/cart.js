// Lógica do carrinho — os itens ficam salvos no localStorage pra não se perderem
// se a pessoa atualizar a página ou voltar depois. Frete e dados de entrega não
// são salvos, pois precisam ser recalculados/conferidos a cada visita.
const CART_STORAGE_KEY = 'cafesograos-carrinho';
// Mesmo teto por item que o backend aplica em /api/create-preference
// (Math.min(50, ...) em server.js) — sem isso, o carrinho deixava somar
// qualquer quantidade e mostrava um subtotal que o servidor nunca cobraria
// de verdade, porque cortava em silêncio na hora de gerar o pagamento.
const CART_MAX_QTY = 50;

const Cart = {
  items: {}, // { productId: qty }
  frete: null, // { valor, prazoDias }
  // Valor mínimo de compra pra frete grátis nesse CEP (R$100/300/500,
  // conforme a localidade) — fica fora de "frete" de propósito, porque não
  // depende do peso e precisa sobreviver a add/remove de item (que zera
  // "frete" pra forçar recálculo do peso), senão a barra de progresso some
  // toda vez que a pessoa mexe no carrinho.
  limiteFreteGratis: null,
  entrega: {}, // cep, endereco, numero, complemento, bairro, cidade, estado
  cliente: {}, // nome, email, telefone

  load() {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '{}');
      if (saved && typeof saved === 'object') this.items = saved;
    } catch (err) {
      console.warn('Não foi possível carregar o carrinho salvo.', err);
    }
  },

  save() {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(this.items));
    } catch (err) {
      console.warn('Não foi possível salvar o carrinho.', err);
    }
  },

  totalWeightKg() {
    const gramas = Object.entries(this.items).reduce((sum, [id, qty]) => {
      const p = PRODUCTS.find(p => p.id === id);
      return sum + (p ? (p.pesoGramas || 300) * qty : 0);
    }, 0);
    // Soma o peso do brinde de boas-vindas (Drip Coffee) mesmo sem saber ainda
    // se esse cliente é novo — nesse ponto do checkout (CEP calculado antes
    // do e-mail) não dá pra saber se ele tem direito ao brinde, nem se ganha
    // 1 ou 2 sachês (só quem se cadastrou antes no popup ganha 2, ver
    // brindeQuantidade em rotas-site.js). Estimar o frete já contando o pior
    // caso (2 sachês) evita que o valor mostrado aqui fique mais barato do
    // que o frete realmente cobrado depois em /api/create-preference.
    // pesoGramasBrindeUnidade é o peso de 1 sachê avulso (30g, confirmado com
    // o dono em 31/12/2026) -- NÃO pesoGramas (esse é da caixa inteira de 8,
    // 300g, só faz sentido pra quem compra a caixa de verdade). Usar
    // pesoGramas aqui era o motivo do frete do carrinho divergir do frete
    // cobrado de verdade no pagamento (varredura 31/12/2026).
    const brinde = PRODUCTS.find(p => p.id === 'drip-coffee-caixa-10');
    const pesoBrindeUnidade = brinde ? (brinde.pesoGramasBrindeUnidade || 30) : 30;
    // Copo de brinde de pedido grande (COPO_BRINDE_CONFIG, ver main.js) --
    // diferente do copo da Black Friday (nunca somado aqui, de propósito
    // nenhum, era só um buraco antigo), este soma mesmo, porque o dono
    // pediu explicitamente que o frete do carrinho bata com o cobrado de
    // verdade no pagamento (31/12/2026). Peso vem de COPO_BRINDE_CONFIG (não
    // de PRODUCTS.find), porque o copo é um produto escondido, tirado de
    // propósito de /api/produtos -- nunca aparece em PRODUCTS no cliente.
    const pesoCopo = this.copoBrindeElegivel() && typeof COPO_BRINDE_CONFIG !== 'undefined' && COPO_BRINDE_CONFIG
      ? (COPO_BRINDE_CONFIG.pesoGramas || 100)
      : 0;
    const gramasComBrinde = gramas + pesoBrindeUnidade * 2 + pesoCopo;
    return gramasComBrinde / 1000;
  },

  grandTotal() {
    return this.totalValue() + (this.frete ? this.frete.valor : 0);
  },

  // Recalcula sozinho quando o carrinho muda DEPOIS que a pessoa já tinha
  // calculado o frete uma vez (this.entrega.cep preenchido) -- sem isso, quem
  // mexesse na quantidade já na etapa 2 do checkout (que não tem campo de CEP
  // nem botão "Calcular frete") ficava travado vendo "Calcule o frete antes
  // de finalizar a compra" sem nenhum jeito de resolver sem voltar pra
  // etapa 1 e descobrir sozinho que precisava clicar em "Calcular frete" de
  // novo. calcularFreteCep (definida em main.js, carregado depois deste
  // arquivo) já lê o CEP direto do campo #inCep, que continua preenchido
  // mesmo com a etapa 1 escondida.
  recalcularFreteSeJaTinhaCep() {
    if (this.entrega && this.entrega.cep && typeof calcularFreteCep === 'function') {
      calcularFreteCep();
    }
  },

  add(id) {
    this.items[id] = Math.min(CART_MAX_QTY, (this.items[id] || 0) + 1);
    this.frete = null;
    this.save();
    this.render();
    this.recalcularFreteSeJaTinhaCep();

    const p = PRODUCTS.find(p => p.id === id);
    if (p && window.gtag) {
      gtag('event', 'add_to_cart', {
        currency: 'BRL',
        value: p.preco,
        items: [{ item_id: id, item_name: p.nome, price: p.preco, quantity: 1 }]
      });
    }
    if (p && window.fbq) {
      fbq('track', 'AddToCart', {
        content_ids: [id],
        content_name: p.nome,
        content_type: 'product',
        num_items: 1,
        currency: 'BRL',
        value: p.preco
      });
    }
  },

  remove(id) {
    delete this.items[id];
    this.frete = null;
    this.save();
    this.render();
    this.recalcularFreteSeJaTinhaCep();
  },

  setQty(id, qty) {
    qty = Math.min(CART_MAX_QTY, Math.max(0, parseInt(qty) || 0));
    this.frete = null;
    if (qty === 0) { this.remove(id); return; }
    this.items[id] = qty;
    this.save();
    this.render();
    this.recalcularFreteSeJaTinhaCep();
  },

  totalItems() {
    return Object.values(this.items).reduce((a, b) => a + b, 0);
  },

  // Remove do carrinho salvo qualquer item cujo produto saiu do catálogo --
  // sem isso, o ícone do carrinho ficava preso num número que nunca
  // aparecia como linha nenhuma ao abrir o carrinho (nem a mensagem de
  // "carrinho vazio", já que totalItems() continuava contando o item
  // fantasma), e se fosse o único item, "Finalizar compra" ainda tentava e
  // o backend recusava com "Carrinho vazio ou inválido" sem pista nenhuma.
  // Só deve ser chamada depois que o catálogo REAL do backend chegou (ver
  // carregarCatalogo em main.js) -- rodar isso contra o catálogo estático
  // de emergência (js/products.js, que fica desatualizado de propósito)
  // arriscaria apagar item ainda válido só porque esse arquivo de reserva
  // não foi atualizado.
  removerItensForaDeLinha() {
    const idsValidos = new Set(PRODUCTS.map((p) => p.id));
    const tinhaFantasma = Object.keys(this.items).some((id) => !idsValidos.has(id));
    if (!tinhaFantasma) return;
    Object.keys(this.items).forEach((id) => {
      if (!idsValidos.has(id)) delete this.items[id];
    });
    this.frete = null;
    this.save();
  },

  totalValue() {
    return Object.entries(this.items).reduce((sum, [id, qty]) => {
      const p = PRODUCTS.find(p => p.id === id);
      return sum + (p ? p.preco * qty : 0);
    }, 0);
  },

  // null enquanto o CEP ainda não foi calculado nenhuma vez (não dá pra
  // saber a faixa de frete grátis sem CEP); depois disso sempre retorna um
  // número, porque a faixa "Brasil inteiro" (R$500) cobre todo mundo.
  faltaParaFreteGratis() {
    if (this.limiteFreteGratis == null) return null;
    return Math.max(0, this.limiteFreteGratis - this.totalValue());
  },

  progressoFreteGratis() {
    if (this.limiteFreteGratis == null || this.limiteFreteGratis <= 0) return 0;
    return Math.min(100, (this.totalValue() / this.limiteFreteGratis) * 100);
  },

  // Espelha blackFridayBeneficios() do backend (server.js) -- mesma regra
  // aprovada: copo sozinho de R$150 a R$170, frete grátis sozinho de R$170
  // a R$300, os dois só a partir de R$300. Os 3 valores vêm de /api/config
  // (BLACK_FRIDAY_CONFIG), nunca fixos aqui -- só é cosmético: quem decide
  // de verdade o que entra no pedido é o backend em /api/create-preference.
  beneficiosBlackFriday() {
    if (typeof blackFridayAtiva !== 'function' || !blackFridayAtiva() || !BLACK_FRIDAY_CONFIG) return null;
    const valor = Number(this.totalValue().toFixed(2));
    const { minimoCopo, minimoFrete, minimoAmbos } = BLACK_FRIDAY_CONFIG;
    return {
      copo: (valor >= minimoCopo && valor < minimoFrete) || valor >= minimoAmbos,
      freteGratis: valor >= minimoFrete
    };
  },

  // Copo de brinde de pedido grande (dono, 31/12/2026) -- regra permanente,
  // independente de data (diferente da Black Friday acima), com estoque
  // limitado. COPO_BRINDE_CONFIG vem de /api/config (main.js), nunca fixo
  // aqui -- só é cosmético: quem decide de verdade o que entra no pedido é
  // o backend em /api/create-preference (usa o subtotal JÁ COM cupom; aqui
  // usamos totalValue(), sem cupom, porque o carrinho não sabe de cupom
  // antes de finalizar -- mesma limitação já aceita no frete grátis/Black
  // acima). Por isso, em casos raros com cupom, esta função pode dizer
  // "você ganhou" e o copo não entrar de verdade no pedido.
  copoBrindeElegivel() {
    if (typeof COPO_BRINDE_CONFIG === 'undefined' || !COPO_BRINDE_CONFIG || !COPO_BRINDE_CONFIG.ativo || COPO_BRINDE_CONFIG.esgotado) return false;
    return Number(this.totalValue().toFixed(2)) >= COPO_BRINDE_CONFIG.minimo;
  },

  toLineItems() {
    return Object.entries(this.items)
      .map(([id, qty]) => {
        const p = PRODUCTS.find(p => p.id === id);
        return p ? { id, title: p.nome, quantity: qty, unit_price: p.preco } : null;
      })
      .filter(Boolean);
  },

  render() {
    const count = this.totalItems();
    document.getElementById('cartCount').textContent = `(${count})`;
    const black = this.beneficiosBlackFriday();

    const itemsEl = document.getElementById('cartItems');
    itemsEl.innerHTML = '';

    // Mesmo escape usado nos cards da vitrine (ver escapeHtml em main.js) --
    // hoje o catálogo não vem de input de cliente, mas o carrinho é a única
    // tela que ainda montava esse HTML sem escapar nada. Guard contra
    // main.js não ter carregado (ver nomeProduto abaixo, mesma razão);
    // compartilhado pelos itens normais e pela linha de brinde da Black
    // Friday mais abaixo, pra não duplicar o mesmo fallback duas vezes.
    const esc = typeof escapeHtml === 'function' ? escapeHtml : (s) => String(s ?? '');

    if (count === 0) {
      itemsEl.innerHTML = `<p class="cart-empty">${t('cart_empty')}</p>`;
    } else {
      Object.entries(this.items).forEach(([id, qty]) => {
        const p = PRODUCTS.find(p => p.id === id);
        if (!p) return;
        const nome = typeof nomeProduto === 'function' ? nomeProduto(p) : p.nome;
        const nomeEsc = esc(nome);
        const idEsc = esc(id);
        const row = document.createElement('div');
        row.className = 'cart-item';
        row.innerHTML = `
          <div class="cart-item-thumb">${p.img ? `<img src="${esc(typeof imagemAtual === 'function' ? imagemAtual(p) : p.img)}" alt="${nomeEsc}">` : ''}</div>
          <div class="cart-item-info">
            <strong>${nomeEsc}</strong>
            <span>R$ ${p.preco.toFixed(2).replace('.', ',')}</span>
          </div>
          <div class="cart-item-qty">
            <button class="qty-btn" data-action="dec" data-id="${idEsc}">−</button>
            <span>${qty}</span>
            <button class="qty-btn" data-action="inc" data-id="${idEsc}"${qty >= CART_MAX_QTY ? ` disabled title="${t('cart_qty_max_title', { max: CART_MAX_QTY })}"` : ''}>+</button>
          </div>
        `;
        itemsEl.appendChild(row);
      });

      // Copo de brinde Black Friday -- só exibição; o backend quem decide
      // de verdade o que entra no pedido em /api/create-preference.
      if (black && black.copo) {
        const giftRow = document.createElement('div');
        giftRow.className = 'cart-item cart-item-brinde';
        const copoProduto = PRODUCTS.find((p) => p.id === 'copo-termico-350');
        const nomeCopo = copoProduto && typeof nomeProduto === 'function' ? nomeProduto(copoProduto) : (copoProduto ? copoProduto.nome : t('copo_nome_fallback'));
        giftRow.innerHTML = `
          <div class="cart-item-thumb"></div>
          <div class="cart-item-info">
            <strong>${esc(nomeCopo)}</strong>
            <span>${esc(t('black_brinde_copo_label'))}</span>
          </div>
        `;
        itemsEl.appendChild(giftRow);
      }

      // Copo de brinde de pedido grande (independente da Black Friday acima
      // -- os dois podem aparecer juntos no mesmo pedido) -- só exibição; o
      // backend quem decide de verdade em /api/create-preference.
      if (this.copoBrindeElegivel()) {
        const copoBrindeRow = document.createElement('div');
        copoBrindeRow.className = 'cart-item cart-item-brinde';
        // Sem PRODUCTS.find aqui -- o copo é um produto escondido, tirado de
        // propósito de /api/produtos, então nunca está em PRODUCTS no
        // cliente. O nome vem sempre do i18n (igual nos dois idiomas, é
        // nome próprio, não traduzido -- ver backend/products.js).
        const nomeCopoBrinde = t('copo_brinde_nome_fallback');
        copoBrindeRow.innerHTML = `
          <div class="cart-item-thumb"></div>
          <div class="cart-item-info">
            <strong>${esc(nomeCopoBrinde)}</strong>
            <span>${esc(t('copo_brinde_label'))}</span>
          </div>
        `;
        itemsEl.appendChild(copoBrindeRow);
      }
    }

    // Barra separada do frete grátis/Black acima -- o valor mínimo do copo
    // não depende de CEP, então já pode mostrar antes da pessoa calcular o
    // frete (diferente da barra de cima, que exige this.entrega.cep).
    const copoProgressoEl = document.getElementById('cartCopoProgresso');
    if (copoProgressoEl) {
      if (count === 0 || typeof COPO_BRINDE_CONFIG === 'undefined' || !COPO_BRINDE_CONFIG || !COPO_BRINDE_CONFIG.ativo || COPO_BRINDE_CONFIG.esgotado) {
        copoProgressoEl.hidden = true;
      } else {
        const ganhou = this.copoBrindeElegivel();
        copoProgressoEl.hidden = false;
        copoProgressoEl.textContent = ganhou
          ? t('copo_brinde_ganhou')
          : t('copo_brinde_faltam', { valor: Math.max(0, COPO_BRINDE_CONFIG.minimo - this.totalValue()).toFixed(2).replace('.', ',') });
        copoProgressoEl.classList.toggle('liberado', ganhou);
      }
    }

    const progressoEl = document.getElementById('cartFreteProgresso');
    if (progressoEl) {
      if (count === 0) {
        progressoEl.hidden = true;
      } else if (black) {
        progressoEl.hidden = false;
        const valor = this.totalValue();
        const { minimoCopo, minimoFrete, minimoAmbos } = BLACK_FRIDAY_CONFIG;
        let texto, pct;
        if (black.copo && black.freteGratis) {
          texto = t('black_progresso_ambos');
          pct = 100;
        } else if (black.freteGratis) {
          const faltaCopo = Math.max(0, minimoAmbos - valor).toFixed(2).replace('.', ',');
          texto = t('black_progresso_so_frete', { falta: faltaCopo });
          pct = Math.min(100, (valor / minimoAmbos) * 100);
        } else if (black.copo) {
          const faltaFrete = Math.max(0, minimoFrete - valor).toFixed(2).replace('.', ',');
          texto = t('black_progresso_so_copo', { falta: faltaFrete });
          pct = Math.min(100, (valor / minimoFrete) * 100);
        } else {
          const faltaCopo = Math.max(0, minimoCopo - valor).toFixed(2).replace('.', ',');
          texto = t('black_progresso_nenhum', { falta: faltaCopo });
          pct = Math.min(100, (valor / minimoCopo) * 100);
        }
        document.getElementById('cartFreteProgressoTexto').textContent = texto;
        document.getElementById('cartFreteProgressoFill').style.width = pct + '%';
        progressoEl.classList.toggle('liberado', black.freteGratis);
      } else {
        const falta = this.faltaParaFreteGratis();
        if (falta === null) {
          progressoEl.hidden = true;
        } else {
          progressoEl.hidden = false;
          const liberado = falta <= 0;
          document.getElementById('cartFreteProgressoTexto').textContent = liberado
            ? t('cart_frete_liberado')
            : t('cart_frete_faltam', { valor: 'R$ ' + falta.toFixed(2).replace('.', ',') });
          document.getElementById('cartFreteProgressoFill').style.width = this.progressoFreteGratis() + '%';
          progressoEl.classList.toggle('liberado', liberado);
        }
      }
    }

    document.getElementById('cartSubtotal').textContent =
      'R$ ' + this.totalValue().toFixed(2).replace('.', ',');
    document.getElementById('cartFrete').textContent = this.frete
      ? (this.frete.valor === 0 ? t('cart_frete_gratis') : 'R$ ' + this.frete.valor.toFixed(2).replace('.', ','))
      : '—';
    document.getElementById('cartTotal').textContent =
      'R$ ' + this.grandTotal().toFixed(2).replace('.', ',');

    // Dica de frete grátis mostrada antes do CEP ser calculado -- some
    // sozinha assim que o frete real chega (nunca junto, senão fica um valor
    // genérico ao lado do valor de verdade já calculado pro CEP da pessoa).
    const freteDicaEl = document.getElementById('cartFreteDica');
    if (freteDicaEl) freteDicaEl.hidden = count === 0 || !!this.frete;

    const entregaEl = document.getElementById('cartEntrega');
    entregaEl.style.display = count === 0 ? 'none' : 'block';

    // Checkout em 2 passos (ver main.js, btnContinuarEntrega): "Finalizar
    // compra" só libera depois que o passo 2 (número/e-mail/CPF) aparecer --
    // sem essa trava, clicar direto no botão do rodapé validava campos que
    // ainda estavam escondidos no passo 2, sem a pessoa nunca ter visto eles.
    const passo2El = document.getElementById('checkoutPasso2');
    document.getElementById('checkoutBtn').disabled = count === 0 || !this.frete || !!(passo2El && passo2El.hidden);
    // Sem isso, depois de remover/alterar a quantidade de um item o frete
    // zerava (precisa recalcular pro peso novo) mas nada na tela avisava —
    // o botão só ficava com uma cor um pouco mais clara, fácil de não notar
    // que estava bloqueado.
    // Esse aviso também é reaproveitado por mostrarErroCheckout() (main.js)
    // pra erro de campo (CPF/nome/etc.) -- enquanto ele estiver no ar
    // (erroCheckoutAtivo), este render() não deve tocar nele por nenhum
    // motivo (troca de idioma, config da Black chegando atrasada etc.),
    // senão o erro desaparece sem o problema real ter sido corrigido.
    if (typeof erroCheckoutAtivo === 'undefined' || !erroCheckoutAtivo) {
      const avisoFreteEl = document.getElementById('cartAvisoFrete');
      avisoFreteEl.hidden = count === 0 || !!this.frete;
      // Se o frete virar null de novo (item mudou, precisa recalcular),
      // esse é sempre o motivo de verdade agora -- o texto tem que voltar a
      // ser o da falta de frete, não um erro de campo antigo que ficou.
      if (!avisoFreteEl.hidden) avisoFreteEl.textContent = t('msg_calcule_frete_antes');
    }
  }
};

Cart.load();

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.qty-btn');
  if (!btn) return;
  const id = btn.dataset.id;
  const current = Cart.items[id] || 0;
  if (btn.dataset.action === 'inc') Cart.setQty(id, current + 1);
  else Cart.setQty(id, current - 1);
});
