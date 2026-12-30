'use strict';
/**
 * Tacógrafo simulado, com dados vazios e avarias à escolha. Serve os testes automáticos e a experiência sem tacógrafo da página.
 * Os ficheiros que produz não têm assinaturas válidas: nenhum programa os aceita como verdadeiros.
 */
const Simulacao = (() => {
  const { bytes: B, juntar } = typeof module !== 'undefined' ? require('./protocolo.js') : Tacografo;

  const lista = (tipo, ...registos) => juntar([
    B(tipo, (registos[0]?.length || 0) >> 8, (registos[0]?.length || 0) & 255, registos.length >> 8, registos.length & 255), ...registos]);
  const instante = s => B(s >>> 24, s >>> 16 & 255, s >>> 8 & 255, s & 255);

  function conteudo(trtp, dia) {
    const secao = trtp & 0x0f;
    const corpo = {
      1: [lista(0x04, new Uint8Array(200)), lista(0x0f, new Uint8Array(205)), lista(0x0a, new Uint8Array(17))],
      2: [lista(0x06, instante(dia)), lista(0x05, new Uint8Array(3)), lista(0x01, ...Array(300).fill(new Uint8Array(2)))],
      3: [lista(0x18), lista(0x15, new Uint8Array(91))],
      4: [lista(0x12, new Uint8Array(64))],
      5: [lista(0x19, new Uint8Array(134))],
    }[secao];
    return juntar([...corpo, lista(0x08, new Uint8Array(64))]);
  }

  class Simulador {
    constructor({ avaria = '', versao = 2, mtu = 23, creditosPrimeiro = false, falhas = 0, atraso = 0 } = {}) {
      Object.assign(this, { avaria, versao, mtu, creditosPrimeiro, falhas, atraso });
      this.pedidos = [];
      this.ligacoes = 0;
      this.esperado = [];
    }

    radio() {
      this.ligacoes++;
      this.creditos = 0;
      this.aEnviar = [];
      this.ativos = [];
      this.fechado = false;
      const eu = this;
      return {
        async abrir(receber) {
          if (eu.falhas-- > 0) throw new Error('GATT 133');
          eu.receber = receber;
        },
        async ativar(canal) {
          if (eu.avaria === 'indicacoes') throw new Error('NotSupportedError');
          eu.ativos.push(canal);
          if (canal === 'creditos' && eu.creditosPrimeiro) eu.receber.creditos(B(4));
        },
        escrever: (canal, dados) => eu.escrever(canal, dados),
        fechar() { eu.fechado = true; },
      };
    }

    async escrever(canal, dados) {
      if (this.fechado) throw new Error('escrita depois de fechar');
      if (this.ativos.length < 2) throw new Error('escrita antes de ativar os dois canais');
      if (canal === 'creditos') {
        if (dados[0] === 255) return;
        if (this.avaria === 'escritaPresa') return new Promise(() => {});
        this.creditos += dados[0];
        if (this.avaria === 'recusa') return void this.receber.creditos(B(255));
        if (this.avaria !== 'semCreditos' && !this.creditosPrimeiro && !this.deuCreditos) {
          this.deuCreditos = true;
          this.receber.creditos(B(4));
        }
        return void this.escoar();
      }
      if (dados.length > this.mtu - 3) throw new Error('pacote maior do que o MTU');
      if (dados[0] !== 1 || dados[1] !== 1) throw new Error('cabeçalho de pacote errado');
      const mensagem = dados.slice(2);
      if (mensagem.at(-1) !== mensagem.slice(0, -1).reduce((x, y) => x + y & 255, 0)) throw new Error('soma errada');
      const comando = mensagem[0] === 0x81 ? B(0x81) : mensagem.slice(4, -1);
      this.pedidos.push(Array.from(comando, b => b.toString(16).padStart(2, '0')).join(''));
      if (this.pedidos.length % 3 === 0) this.receber.creditos(B(4));
      if (this.atraso) setTimeout(() => this.fechado || this.responder(comando), this.atraso);
      else this.responder(comando);
    }

    responder(comando) {
      const [sid, trtp] = comando;
      if (this.avaria === 'pendente') this.enviar(B(0x7f, sid, 0x78));
      if (this.avaria === 'ocupado' && sid === 0x35 && !this.jaOcupado) {
        this.jaOcupado = true;
        return this.enviar(B(0x7f, sid, 0x21));
      }
      if (sid === 0x36) {
        if (trtp === 0) return this.enviar(this.versao === 2 ? B(0x76, 0, 2, 2) : B(0x7f, 0x36, 0x12));
        const dia = comando.length === 6 ? new DataView(comando.buffer, comando.byteOffset).getUint32(2) : undefined;
        if (this.avaria === 'diaVazio' && new Date(dia * 1000).getUTCDate() === 2) return this.enviar(B(0x7f, 0x36, 0xfa));
        if (this.avaria === 'quebra' && (trtp & 15) === 3) return this.receber.falha(new Error('ligação perdida'));
        const dados = conteudo(trtp, this.avaria === 'dataErrada' ? dia + 86400 : dia);
        if (this.avaria === 'semAssinatura' && (trtp & 15) === 1) dados[dados.length - 69] = 7;
        this.esperado.push(B(0x76, trtp), dados);
        this.partes = [];
        if (dados.length + 2 < 255) return this.enviar(juntar([B(0x76, trtp), dados]));
        for (let i = 0, n = 1; i <= dados.length; i += 251, n++) this.partes.push(juntar([B(0x76, trtp, n >> 8, n & 255), dados.slice(i, i + 251)]));
        return this.enviar(this.partes[0]);
      }
      if (sid === 0x83) return this.enviar(this.partes[(comando[2] << 8 | comando[3]) - (this.avaria === 'contador' ? 2 : 1)]);
      if (sid === 0x37 && this.avaria === 'fim') return this.enviar(B(0x7f, 0x37, 0x22));
      this.enviar({ 0x81: B(0xc1, 0xea, 0x8f), 0x10: B(0x50, 0x81), 0x35: B(0x75, 0, 0xff), 0x37: B(0x77), 0x82: B(0xc2) }[sid]);
    }

    enviar(dados) {
      const corpo = juntar([B(0x80, 0xf0, 0xee, dados.length), dados]);
      const mensagem = juntar([corpo, B(corpo.reduce((x, y) => x + y & 255, 0) ^ (this.avaria === 'soma' ? 1 : 0))]);
      const tamanho = this.mtu - 5, total = Math.ceil(mensagem.length / tamanho);
      for (let i = 0; i < total; i++) this.aEnviar.push(juntar([B(i ? 0 : total, i + 1), mensagem.slice(i * tamanho, (i + 1) * tamanho)]));
      this.escoar();
    }

    escoar() {
      while (this.creditos > 0 && this.aEnviar.length && !this.fechado) {
        this.creditos--;
        this.receber.fifo(this.aEnviar.shift());
      }
    }
  }

  return { Simulador, lista };
})();

if (typeof module !== 'undefined') module.exports = Simulacao;
