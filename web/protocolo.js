'use strict';
/**
 * Descarga da memória do tacógrafo pela interface ITS (Bluetooth de baixo consumo).
 *
 * Transporte: «Smart Tachograph V2: Transport protocol for ITS» 1.0, secções 4.2 a 4.6.
 * Mensagens: Regulamento de Execução (UE) 2016/799, anexo I C, apêndice 7, secção 2.2,
 * com as alterações do Regulamento de Execução (UE) 2021/1228.
 */
const Tacografo = (() => {
  const UUID = {
    servico: 'eef90782-55dd-4388-b80b-695aba7a69b5',
    creditos: 'db9c4128-bff3-41fe-a306-fb6f9a8aeb2d',
    fifo: '29d3a479-1592-47df-80a4-afa742d369bb',
  };

  const FECHAR_CANAL = 0xff;
  const JANELA_CREDITOS = 16; // uma mensagem completa ocupa no máximo 15 pacotes com o MTU mínimo
  const MAXIMO_BYTES = 32 * 1024 * 1024;
  const MAXIMO_DIAS = 90;
  const DIA = 86400;

  const SID = {
    INICIAR: 0x81, DIAGNOSTICO: 0x10, PEDIR_MEMORIA: 0x35, TRANSFERIR: 0x36,
    CONFIRMAR: 0x83, SAIR: 0x37, TERMINAR: 0x82, RECUSA: 0x7f,
  };
  const RECUSA = {
    0x10: 'pedido recusado', 0x11: 'serviço não suportado', 0x12: 'função não suportada', 0x13: 'comprimento inválido',
    0x21: 'tacógrafo ocupado', 0x22: 'condições não reunidas', 0x31: 'pedido fora do intervalo', 0x33: 'acesso recusado',
    0x50: 'descarga não aceite', 0xfa: 'dados não disponíveis',
  };
  const OCUPADO = 0x21, PENDENTE = 0x78, SEM_DADOS = 0xfa;

  // Pedidos de cada versão da geração 2. A velocidade detalhada é igual nas duas.
  const BLOCOS = {
    1: { resumo: 0x21, atividades: 0x22, eventos: 0x23, velocidade: 0x24, tecnicos: 0x25 },
    2: { resumo: 0x31, atividades: 0x32, eventos: 0x33, velocidade: 0x24, tecnicos: 0x35 },
  };
  const LISTA_ASSINATURA = 0x08, LISTA_DATA = 0x06;

  class ErroTacografo extends Error {
    constructor(mensagem, { codigo = 0, repetivel = false } = {}) {
      super(mensagem);
      this.name = 'ErroTacografo';
      this.codigo = codigo;
      this.repetivel = repetivel;
    }
  }

  const bytes = (...valores) => Uint8Array.of(...valores);
  const hex = n => n.toString(16).padStart(2, '0').toUpperCase();
  const pausa = ms => new Promise(resolver => setTimeout(resolver, ms));
  const soma = dados => dados.reduce((total, b) => (total + b) & 0xff, 0);

  function exigir(condicao, mensagem, opcoes) {
    if (!condicao) throw new ErroTacografo(mensagem, opcoes);
  }

  function juntar(partes) {
    const tudo = new Uint8Array(partes.reduce((n, parte) => n + parte.length, 0));
    let posicao = 0;
    for (const parte of partes) {
      tudo.set(parte, posicao);
      posicao += parte.length;
    }
    return tudo;
  }

  /** Mensagem do apêndice 7: cabeçalho, dados e soma de controlo. */
  function codificar(comando) {
    const corpo = comando[0] === SID.INICIAR
      ? [0x81, 0xee, 0xf0, SID.INICIAR]
      : [0x80, 0xee, 0xf0, comando.length, ...comando];
    return bytes(...corpo, soma(corpo));
  }

  function descodificar(mensagem) {
    exigir(mensagem.length >= 5 && mensagem[1] === 0xf0 && mensagem[2] === 0xee && (mensagem[0] & 0xc0) === 0x80,
      'O tacógrafo enviou um cabeçalho inesperado.');
    const curto = mensagem[0] & 0x3f;
    const inicio = curto ? 3 : 4;
    exigir((curto || mensagem[3]) === mensagem.length - inicio - 1, 'O tacógrafo enviou uma mensagem com o tamanho errado.');
    exigir(soma(mensagem.subarray(0, -1)) === mensagem[mensagem.length - 1], 'A soma de controlo não bate certo.');
    return mensagem.slice(inicio, -1);
  }

  /** Junta os pacotes Bluetooth de uma mensagem: [total, 1, …], [0, 2, …], [0, 3, …]. */
  class Recetor {
    constructor() {
      this.total = 0;
      this.partes = [];
    }

    get aMeio() {
      return this.total > 0;
    }

    receber(pacote) {
      exigir(pacote.length >= 3, 'Pacote Bluetooth incompleto.');
      if (!this.total) {
        exigir(pacote[0] >= 1 && pacote[1] === 1, 'Início de mensagem Bluetooth inválido.');
        this.total = pacote[0];
      } else {
        exigir(pacote[0] === 0 && pacote[1] === this.partes.length + 1, 'Pacotes Bluetooth fora de ordem.');
      }
      this.partes.push(pacote.slice(2));
      if (this.partes.length < this.total) return null;
      const mensagem = juntar(this.partes);
      this.total = 0;
      this.partes = [];
      return descodificar(mensagem);
    }
  }

  /** Lista de dias, em segundos UTC. */
  function dias(primeiro, ultimo) {
    const segundos = texto => Date.parse(texto + 'T00:00:00Z') / 1000;
    const inicio = segundos(primeiro), fim = segundos(ultimo);
    exigir(inicio > 0 && fim >= inicio && fim <= Date.now() / 1000 && fim - inicio < MAXIMO_DIAS * DIA,
      `Escolhe entre 1 e ${MAXIMO_DIAS} dias, sem datas futuras.`);
    return Array.from({ length: 1 + (fim - inicio) / DIA }, (_, i) => inicio + i * DIA);
  }

  const data = segundos => new Date(segundos * 1000).toISOString().slice(0, 10);

  /** Percorre as listas de registos da geração 2 e confirma que o bloco está completo, assinado e é do dia pedido. */
  function validarBloco(conteudo, dia) {
    const vista = new DataView(conteudo.buffer, conteudo.byteOffset, conteudo.byteLength);
    let posicao = 0, ultima = null;
    while (posicao < conteudo.length) {
      exigir(posicao + 5 <= conteudo.length, 'Bloco incompleto.');
      const tipo = conteudo[posicao], tamanho = vista.getUint16(posicao + 1), quantos = vista.getUint16(posicao + 3);
      const inicio = posicao + 5;
      posicao = inicio + tamanho * quantos;
      exigir(posicao <= conteudo.length, 'Bloco truncado.');
      if (tipo === LISTA_DATA && dia !== undefined) {
        exigir(quantos === 1 && tamanho === 4 && vista.getUint32(inicio) === dia, 'O dia recebido não é o dia pedido.');
      }
      ultima = { tipo, quantos };
    }
    exigir(ultima && ultima.tipo === LISTA_ASSINATURA && ultima.quantos === 1, 'O bloco não traz assinatura digital.');
  }

  /**
   * Uma descarga completa.
   * `criarRadio(tentativa)` devolve um objeto com abrir, ativar, escrever e fechar (ver radio.js).
   */
  class Sessao {
    constructor(criarRadio, { relatar = () => {}, registar = () => {}, tempos = {} } = {}) {
      this.criarRadio = criarRadio;
      this.relatar = relatar;
      this.registar = registar;
      this.tempos = {
        ligar: 40000, ativar: 60000, primeirosCreditos: 1500, creditos: 12000, escrita: 12000, resposta: 6000,
        antesDeRepetir: 1500, entreMensagens: 12, tentativas: 3, ...tempos,
      };
      this.contadores = { tentativas: 0, pacotes: 0, mensagens: 0, blocos: 0, bytes: 0, creditosDados: 0, creditosRecebidos: 0 };
      this.cancelada = false;
    }

    // Ligação

    async ligar() {
      for (let tentativa = 1; ; tentativa++) {
        this.contadores.tentativas = tentativa;
        try {
          return await this.abrirCanal(tentativa);
        } catch (erro) {
          this.radio?.fechar();
          if (this.cancelada) throw this.erro;
          if (tentativa >= this.tempos.tentativas) throw erro;
          this.registar(`Tentativa ${tentativa} falhou: ${erro.name} · ${erro.message}`);
          await pausa(this.tempos.antesDeRepetir);
          if (this.cancelada) throw this.erro;
        }
      }
    }

    async abrirCanal(tentativa) {
      this.erro = null;
      this.terminada = false;
      this.recetor = new Recetor();
      this.fila = [];
      this.creditosParaEnviar = 0;
      this.creditosDoTacografo = 0;
      this.escritas = Promise.resolve();
      this.interrupcao = new AbortController();
      const radio = this.radio = this.criarRadio(tentativa);
      const atual = funcao => valor => { if (this.radio === radio) funcao(valor); };

      this.etapa('Ligar ao tacógrafo', 0);
      await this.comLimite(() => radio.abrir({
        creditos: atual(dados => this.receberCreditos(dados)),
        fifo: atual(dados => this.receberDados(dados)),
        falha: atual(erro => this.falhar(erro)),
      }), 'ligação Bluetooth', this.tempos.ligar);

      // Secção 4.4: ativar as indicações é o que desencadeia o emparelhamento, se ainda não existir.
      // Primeiro os dados: alguns tacógrafos enviam créditos assim que esse canal é ativado.
      for (const canal of ['fifo', 'creditos']) {
        this.etapa(canal === 'fifo' ? 'Ativar o canal de dados' : 'Ativar o canal de créditos', 1);
        await this.comLimite(() => radio.ativar(canal), 'ativação do canal; confirma o emparelhamento', this.tempos.ativar);
      }

      // A secção 4.1 diz que é o tacógrafo a dar créditos primeiro e a 4.3 diz que é o telemóvel. Aceitam-se as duas ordens.
      this.etapa('Trocar créditos', 2);
      await this.esperar(() => this.creditosParaEnviar > 0, 'créditos', this.tempos.primeirosCreditos).catch(erro => {
        if (this.erro || !erro.repetivel) throw erro;
      });
      await this.darCreditos();
      await this.esperar(() => this.creditosParaEnviar > 0, 'créditos do tacógrafo', this.tempos.creditos);
    }

    interromper() {
      this.cancelada = true;
      this.falhar(new ErroTacografo('Descarga interrompida.'));
    }

    falhar(erro) {
      if (this.erro || this.terminada) return;
      this.erro = erro;
      this.interrupcao?.abort();
      this.radio?.fechar();
    }

    // Canal: créditos, pacotes e tempos de espera

    async comLimite(operacao, nome, ms) {
      if (this.erro) throw this.erro;
      let relogio, aoInterromper;
      const sinal = this.interrupcao.signal;
      try {
        return await Promise.race([
          new Promise((_, rejeitar) => {
            aoInterromper = () => rejeitar(this.erro);
            sinal.addEventListener('abort', aoInterromper, { once: true });
            relogio = setTimeout(() => rejeitar(new ErroTacografo(`Sem resposta em: ${nome}.`, { repetivel: true })), ms);
          }),
          Promise.resolve().then(operacao),
        ]);
      } finally {
        clearTimeout(relogio);
        sinal.removeEventListener('abort', aoInterromper);
      }
    }

    async esperar(condicao, nome, ms) {
      if (!condicao()) {
        try {
          await this.comLimite(() => new Promise(resolver => {
            this.acordar = () => condicao() && resolver();
            this.acordar(); // pode ter chegado entretanto
          }), nome, ms);
        } finally {
          this.acordar = null;
        }
      }
      if (this.erro) throw this.erro;
    }

    escrever(canal, dados) {
      const escrita = this.escritas.then(() => this.comLimite(() => this.radio.escrever(canal, dados), `escrita no canal ${canal}`, this.tempos.escrita));
      this.escritas = escrita.catch(erro => this.falhar(erro));
      return escrita;
    }

    darCreditos() {
      const quantidade = JANELA_CREDITOS - this.creditosDoTacografo;
      this.creditosDoTacografo += quantidade;
      this.contadores.creditosDados += quantidade;
      return this.escrever('creditos', bytes(quantidade));
    }

    receberCreditos(dados) {
      if (this.erro || this.terminada) return;
      if (dados.length !== 1 || dados[0] === FECHAR_CANAL) {
        this.falhar(new ErroTacografo('O tacógrafo recusou ou fechou o canal. Confirma que o cartão de empresa está inserido e que a porta frontal não está em uso.'));
        return;
      }
      this.creditosParaEnviar += dados[0];
      this.contadores.creditosRecebidos += dados[0];
      this.acordar?.();
    }

    receberDados(pacote) {
      if (this.erro || this.terminada) return;
      try {
        exigir(this.creditosDoTacografo > 0, 'O tacógrafo enviou dados sem ter créditos.');
        this.creditosDoTacografo--;
        this.contadores.pacotes++;
        const mensagem = this.recetor.receber(pacote);
        if (mensagem) {
          exigir(this.fila.length < 8, 'O tacógrafo enviou respostas a mais.');
          this.fila.push(mensagem);
          this.contadores.mensagens++;
        }
        if (this.creditosDoTacografo <= JANELA_CREDITOS / 2) this.darCreditos().catch(erro => this.falhar(erro));
        this.acordar?.();
      } catch (erro) {
        this.falhar(erro);
      }
    }

    // Pedidos e respostas

    async pedir(comando, esperado, { prefixo = false } = {}) {
      const sid = comando[0];
      const nome = `resposta ao pedido ${hex(sid)}${sid === SID.TRANSFERIR ? ' ' + hex(comando[1]) : ''}`;
      for (let tentativa = 1; ; tentativa++) {
        await this.esperar(() => this.creditosParaEnviar > 0, 'créditos do tacógrafo', this.tempos.creditos);
        await pausa(this.tempos.entreMensagens); // P3 mínimo
        if (this.erro) throw this.erro;
        exigir(!this.fila.length && !this.recetor.aMeio, 'O tacógrafo respondeu fora de ordem.');
        this.creditosParaEnviar--;
        await this.escrever('fifo', bytes(1, 1, ...codificar(comando))); // todos os pedidos cabem num pacote
        const resposta = await this.lerResposta(sid, nome);
        if (resposta === null) {
          exigir(tentativa < 4, 'O tacógrafo está ocupado. Tenta novamente daqui a pouco.');
          await pausa(250 * tentativa);
          continue;
        }
        exigir(esperado.every((b, i) => resposta[i] === b) && (prefixo || resposta.length === esperado.length),
          `O tacógrafo respondeu de forma inesperada ao pedido ${hex(sid)}.`);
        return resposta;
      }
    }

    /** Devolve a resposta, ou null se o tacógrafo pedir para repetir. */
    async lerResposta(sid, nome) {
      for (let pendentes = 0; pendentes < 60; pendentes++) {
        await this.esperar(() => this.fila.length > 0, nome, this.tempos.resposta);
        const resposta = this.fila.shift();
        if (resposta[0] !== SID.RECUSA) return resposta;
        exigir(resposta.length === 3 && (resposta[1] === sid || (sid === SID.CONFIRMAR && resposta[1] === SID.TRANSFERIR)),
          'O tacógrafo recusou um pedido que não foi feito.');
        const codigo = resposta[2];
        if (codigo === PENDENTE) continue;
        if (codigo === OCUPADO) return null;
        throw new ErroTacografo(`O tacógrafo recusou o pedido: ${RECUSA[codigo] || 'motivo desconhecido'} (7F ${hex(resposta[1])} ${hex(codigo)}).`, { codigo });
      }
      throw new ErroTacografo('O tacógrafo não acabou de preparar os dados.');
    }

    /** Pede um bloco e junta as submensagens (DDP_003 e DDP_004). */
    async transferir(trtp, dia) {
      const comando = [SID.TRANSFERIR, trtp];
      if (dia !== undefined) comando.push(dia >>> 24, dia >>> 16 & 0xff, dia >>> 8 & 0xff, dia & 0xff);
      const esperado = [0x76, trtp];
      let resposta = await this.pedir(comando, esperado, { prefixo: true });
      if (resposta.length < 255) return resposta.slice(2);
      const partes = [];
      let recebidos = 0;
      for (let numero = 1; ; numero++) {
        exigir(resposta.length >= 4 && (resposta[2] << 8 | resposta[3]) === numero,
          'Falta uma parte dos dados enviados pelo tacógrafo.');
        partes.push(resposta.slice(4));
        recebidos += resposta.length - 4;
        exigir(this.contadores.bytes + recebidos <= MAXIMO_BYTES, 'A descarga passou o limite de 32 MB.');
        if (resposta.length < 255) return juntar(partes);
        exigir(numero < 0xfffe, 'O bloco é demasiado grande.');
        const seguinte = numero + 1;
        resposta = await this.pedir([SID.CONFIRMAR, 0x76, seguinte >> 8, seguinte & 0xff], esperado, { prefixo: true });
      }
    }

    /**
     * O bloco 00 só existe na versão 2; as anteriores recusam-no. Não vai para o ficheiro: não é assinado, só diz a versão,
     * e há programas que não abrem um ficheiro que comece por 76 00 (GloboFleet CC Plus 2.14.2).
     */
    async versaoDoTacografo() {
      try {
        const conteudo = await this.transferir(0x00);
        exigir(conteudo.length === 2, 'O tacógrafo não indicou a versão.');
        this.registar(`Tacógrafo da geração 2, versão 2 (interface ${hex(conteudo[0])} ${hex(conteudo[1])})`);
        return 2;
      } catch (erro) {
        if (![0x10, 0x11, 0x12, 0x31].includes(erro.codigo)) throw erro;
        this.registar('Tacógrafo da geração 2, versão 1');
        return 1;
      }
    }

    // Descarga

    /**
     * Devolve { dados, completa, semDados, erro }. Cada bloco tem a sua assinatura: se a ligação cair a meio,
     * os que já chegaram continuam válidos e são devolvidos com completa = false.
     */
    async descarregar({ primeiro, ultimo, velocidade = false }) {
      const lista = dias(primeiro, ultimo);
      this.total = lista.length + 7 + (velocidade ? 1 : 0);
      const blocos = [], semDados = [];
      let temResumo = false;
      try {
        await this.ligar();
        this.etapa('Iniciar a comunicação', 3);
        await this.pedir([SID.INICIAR], [0xc1, 0xea, 0x8f]);
        await this.pedir([SID.DIAGNOSTICO, 0x81], [0x50, 0x81]);
        await this.pedir([SID.PEDIR_MEMORIA, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff], [0x75, 0x00, 0xff]);

        const trtp = BLOCOS[await this.versaoDoTacografo()];
        const plano = [
          { trtp: trtp.resumo, nome: 'Resumo e certificados' }, // DDP_054: obrigatório, traz os certificados
          ...lista.map(dia => ({ trtp: trtp.atividades, nome: `Atividades de ${data(dia)}`, dia })),
          { trtp: trtp.eventos, nome: 'Eventos e falhas' },
          ...(velocidade ? [{ trtp: trtp.velocidade, nome: 'Velocidade detalhada' }] : []),
          { trtp: trtp.tecnicos, nome: 'Dados técnicos' },
        ];
        for (const [i, parte] of plano.entries()) {
          this.etapa(parte.nome, 4 + i);
          let conteudo;
          try {
            conteudo = await this.transferir(parte.trtp, parte.dia);
          } catch (erro) {
            if (parte.dia === undefined || erro.codigo !== SEM_DADOS) throw erro;
            semDados.push(data(parte.dia)); // a viatura não tem registos nesse dia
            continue;
          }
          validarBloco(conteudo, parte.dia);
          blocos.push(juntar([bytes(0x76, parte.trtp), conteudo]));
          temResumo = true;
          this.contadores.blocos++;
          this.contadores.bytes += conteudo.length + 2;
        }
        this.etapa('Terminar', this.total - 1);
        await this.terminar();
        this.etapa('Concluída', this.total);
        return { dados: juntar(blocos), completa: true, semDados, erro: null };
      } catch (falha) {
        const erro = this.erro || falha;
        if (!temResumo) throw erro;
        this.registar(`Descarga incompleta: ${erro.message}`);
        return { dados: juntar(blocos), completa: false, semDados, erro };
      } finally {
        this.terminada = true;
        this.radio?.fechar();
      }
    }

    /** Os dados já estão completos: uma falha aqui não os invalida. */
    async terminar() {
      try {
        await this.pedir([SID.SAIR], [0x77]);
        await this.pedir([SID.TERMINAR], [0xc2]);
        this.terminada = true;
        await this.radio.escrever('creditos', bytes(FECHAR_CANAL));
      } catch (erro) {
        if (this.cancelada) throw erro;
        this.registar(`O tacógrafo não confirmou o fim: ${erro.message}`);
      }
    }

    etapa(nome, posicao) {
      this.relatar(nome, posicao, this.total || posicao + 1);
    }
  }

  return { UUID, Sessao, Recetor, ErroTacografo, codificar, descodificar, validarBloco, dias, data, juntar, bytes };
})();

if (typeof module !== 'undefined') module.exports = Tacografo;
