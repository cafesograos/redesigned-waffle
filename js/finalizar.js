// Página aberta pelo link que a assistente manda no WhatsApp: o cliente
// confere o pedido, digita o CPF aqui (nunca no chat) e segue pro pagamento.
(function () {
  const API_BASE = 'https://cafesograos-backend-production.up.railway.app';
  const $ = (id) => document.getElementById(id);
  const token = location.hash.slice(1);
  const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  $('year').textContent = new Date().getFullYear();

  async function chamar(rota, corpo) {
    let res;
    try {
      res = await fetch(API_BASE + rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    } catch (_) {
      throw new Error('Sem conexão no momento. Confira sua internet e tente de novo.');
    }
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(dados.error || 'Algo deu errado. Tente de novo em instantes.'), { campo: dados.campo });
    return dados;
  }

  function linha(nome, valor) {
    const li = document.createElement('li');
    [nome, valor].forEach((t) => { const s = document.createElement('span'); s.textContent = t; li.appendChild(s); });
    $('itens').appendChild(li);
  }

  function cpfValido(valor) {
    const c = valor.replace(/\D/g, '');
    if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    const digito = (n) => {
      let soma = 0;
      for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i);
      return ((soma * 10) % 11) % 10;
    };
    return digito(9) === Number(c[9]) && digito(10) === Number(c[10]);
  }

  async function carregar() {
    try {
      const p = await chamar('/api/finalizar/consultar', { token });
      if (p.pago) {
        $('titulo').textContent = 'Pedido já pago';
        $('texto').textContent = 'Recebemos o pagamento do pedido #' + p.pedido + '. Obrigado!';
        return;
      }
      $('texto').textContent = (p.nome ? p.nome + ', confira' : 'Confira') + ' seu pedido e coloque seu CPF para pagar.';
      $('numero').textContent = 'Pedido #' + p.pedido;
      p.itens.forEach((i) => linha(i.quantidade + 'x ' + i.nome.replace(/ — /g, ', '), i.preco > 0 ? reais(i.preco * i.quantidade) : 'Brinde'));
      linha('Frete', p.frete > 0 ? reais(p.frete) : 'Grátis');
      $('total').textContent = reais(p.total);
      $('cupom').hidden = !p.cupom;
      $('pedido').hidden = false;
    } catch (err) {
      $('titulo').textContent = 'Não conseguimos abrir o pedido';
      $('texto').textContent = err.message;
      $('ajuda').hidden = false;
    }
  }

  function mostrarErro(msg, campo = 'documento') {
    $('erro').textContent = msg;
    ['documento', 'email'].forEach((id) => $(id).setAttribute('aria-invalid', msg && id === campo ? 'true' : 'false'));
  }

  $('email').addEventListener('input', () => mostrarErro(''));

  $('documento').addEventListener('input', () => {
    mostrarErro('');
    if ($('estrangeiro').checked) return;
    $('documento').value = $('documento').value.replace(/\D/g, '').slice(0, 11)
      .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  });

  $('estrangeiro').addEventListener('change', () => {
    const passaporte = $('estrangeiro').checked;
    const campo = $('documento');
    $('rotulo').textContent = passaporte ? 'Número do passaporte' : 'Seu CPF';
    campo.inputMode = passaporte ? 'text' : 'numeric';
    campo.maxLength = passaporte ? 20 : 14;
    campo.placeholder = passaporte ? '' : '000.000.000-00';
    campo.value = '';
    mostrarErro('');
    campo.focus();
  });

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const passaporte = $('estrangeiro').checked;
    const documento = $('documento').value.trim();
    if (passaporte ? documento.length < 5 : !cpfValido(documento)) {
      mostrarErro(passaporte ? 'Confira o número do passaporte.' : 'Confira o CPF: esse número não é válido.');
      $('documento').focus();
      return;
    }
    const email = $('cupom').hidden ? '' : $('email').value.trim();
    if (email && !$('email').checkValidity()) {
      mostrarErro('Confira o e-mail, ou deixe em branco.', 'email');
      $('email').focus();
      return;
    }
    $('botao').disabled = true;
    $('botao').textContent = 'Abrindo o pagamento...';
    try {
      const { link } = await chamar('/api/finalizar/documento', { token, documento, email });
      location.href = link;
    } catch (err) {
      mostrarErro(err.message, err.campo);
    }
    $('botao').disabled = false;
    $('botao').textContent = 'Ir para o pagamento';
  });

  carregar();
})();
