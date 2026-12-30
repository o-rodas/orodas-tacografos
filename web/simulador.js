'use strict';
/**
 * Tacógrafo simulado, com avarias à escolha. Serve os testes automáticos e a experiência sem tacógrafo da página.
 * Os blocos têm a estrutura da geração 2, versão 2 (anexo I C, apêndices 1 e 7), com um motorista e uma viatura inventados.
 * As assinaturas não são válidas: o ficheiro nunca passa por verdadeiro.
 */
const Simulacao = (() => {
  const { bytes: B, juntar } = typeof module !== 'undefined' ? require('./protocolo.js') : Tacografo;

  // Campos

  const inteiro = (valor, tamanho) => Uint8Array.from({ length: tamanho }, (_, i) => Math.floor(valor / 256 ** (tamanho - 1 - i)) & 255);
  const zeros = tamanho => new Uint8Array(tamanho);
  const ascii = (texto, tamanho) => Uint8Array.from(texto.padEnd(tamanho).slice(0, tamanho), letra => letra.charCodeAt(0));
  const texto = (valor, tamanho = 36) => juntar([B(1), ascii(valor, tamanho - 1)]); // página de códigos e texto
  const deHex = valor => Uint8Array.from(valor.match(/../g), par => parseInt(par, 16));

  /** Lista de registos: tipo, tamanho de cada um, quantidade e conteúdo. */
  const lista = (tipo, ...registos) => juntar([B(tipo), inteiro(registos[0]?.length || 0, 2), inteiro(registos.length, 2), ...registos]);
  const listaVazia = (tipo, tamanho) => juntar([B(tipo), inteiro(tamanho, 2), inteiro(0, 2)]);

  const HORA = 3600, DIA = 86400;
  const VALIDADE = Date.UTC(2031, 0, 1) / 1000, FABRICO = Date.UTC(2026, 0, 1) / 1000;
  const KM = 1000, KM_POR_DIA = 200;
  const PORTUGAL = 0x27, CONDUTOR = 1, OFICINA = 2, EMPRESA = 4;
  const VIN = ascii('SIMULACAO00000001', 17);
  const MATRICULA = juntar([B(PORTUGAL), texto('SIMULACAO', 14)]);

  const cartao = tipo => juntar([B(tipo, PORTUGAL), ascii('TESTE00000000' + tipo + '00', 16)]);
  const cartaoG2 = tipo => juntar([cartao(tipo), B(2)]);
  const mudanca = (minuto, atividade, semCartao = 0, ranhura = 0) => inteiro(ranhura << 15 | semCartao << 13 | atividade << 11 | minuto, 2);
  const REPOUSO = 0, TRABALHO = 2, CONDUCAO = 3;

  // Certificados de teste, emitidos por uma autoridade inventada.
  const CERTIFICADO_ESTADO = deHex(
    '7f2181c87f4e81815f290100420827545354000000015f4c07ffffffffffffff7f494d06082a8648ce3d030107864104d3315957481816a59977ec57'
    + '3c084fffbdbda05bbfaec2139075c2fce5809d45b3cedaf39ede95c1efd87cd46203a935b7350ee4deda6a06344b8a6fad2e0a825f20082754535400'
    + '0000025f2504600000005f2404700000005f3740c342e75a56f1920235ab6e33ff3ed5538084b9c53a72ac2037dbbd3bd10f7d304f1496e5266ee9c2'
    + '067608b6d48d91ab81ba9279fc99248fc9b5348305f03cd6');
  const CERTIFICADO_TACOGRAFO = deHex(
    '7f2181c87f4e81815f290100420827545354000000025f4c07ffffffffffffff7f494d06082a8648ce3d030107864104f5271fc89ad3c6530f2754a3'
    + 'ea101279c367514efd11feeddee6882a78ad7a6b74c3bb1afe014288bf2684a00c31ff91bb8c68894867e3707faf31c23db632035f200853494d554c'
    + '41444f5f2504600000005f2404700000005f37409eb976d9744e322ae2c72c1f28a25e95559c92fcd8d5750ad182583f1080073b23e5e5e2fee819ba'
    + 'c3c9f83f68bac46c684481dec045876135811b96f4ec4f26');
  const ASSINATURA = lista(0x08, new Uint8Array(64).fill(0x11));

  const quilometros = dia => KM + KM_POR_DIA * (Math.floor(dia / DIA) % 1000);

  function resumo(agora, versao) {
    return [
      lista(0x04, CERTIFICADO_ESTADO), lista(0x0f, CERTIFICADO_TACOGRAFO), lista(0x0a, VIN),
      versao === 2 ? lista(0x24, MATRICULA) : lista(0x0b, MATRICULA.slice(1)),
      lista(0x03, inteiro(agora, 4)), lista(0x13, juntar([inteiro(agora - 365 * DIA, 4), inteiro(agora, 4)])), lista(0x02, B(0x04)),
      lista(0x14, juntar([inteiro(agora - 28 * DIA, 4), cartaoG2(EMPRESA), texto('EMPRESA SIMULADA')])),
      listaVazia(0x10, 99), listaVazia(0x11, 32),
    ];
  }

  /** Um dia de trabalho: das 6h00 às 15h30, com oito horas de condução e uma pausa de uma hora. */
  function atividades(dia, versao) {
    const entrada = dia + 6 * HORA, saida = dia + 15.5 * HORA, km = quilometros(dia);
    const posicao = zeros(versao === 2 ? 12 : 11);
    const local = (instante, tipo, odometro) => juntar([cartaoG2(CONDUTOR), inteiro(instante, 4), B(tipo, PORTUGAL, 0), inteiro(odometro, 3), posicao]);
    return [
      lista(0x06, inteiro(dia, 4)), lista(0x05, inteiro(km, 3)),
      lista(0x0d, juntar([
        texto('SIMULADO'), texto('MOTORISTA'), cartaoG2(CONDUTOR), inteiro(VALIDADE, 4), inteiro(entrada, 4), inteiro(km, 3), B(0),
        inteiro(saida, 4), inteiro(km + KM_POR_DIA, 3), MATRICULA, inteiro(entrada - 14 * HORA, 4), B(2), B(0)])),
      lista(0x01, mudanca(0, REPOUSO, 1), mudanca(0, REPOUSO, 1, 1), mudanca(360, TRABALHO), mudanca(390, CONDUCAO), mudanca(630, REPOUSO),
        mudanca(690, CONDUCAO), mudanca(930, REPOUSO, 1)),
      lista(0x1c, local(entrada, 0, km), local(saida, 1, km + KM_POR_DIA)),
      listaVazia(0x16, versao === 2 ? 57 : 56), listaVazia(0x09, 5),
      ...(versao === 2 ? [listaVazia(0x22, 55), listaVazia(0x23, 58)] : []),
    ];
  }

  const eventos = () => [listaVazia(0x18, 90), listaVazia(0x15, 91), lista(0x1a, zeros(9)), listaVazia(0x1b, 32), listaVazia(0x1e, 99)];

  const velocidade = agora => [lista(0x12, juntar([inteiro(agora - agora % 60, 4), zeros(60)]))];

  function tecnicos(versao) {
    const calibracao = juntar([
      B(3), texto('OFICINA SIMULADA'), texto('MORADA SIMULADA'), cartao(OFICINA), inteiro(VALIDADE, 4), VIN, MATRICULA,
      inteiro(8000, 2), inteiro(8000, 2), inteiro(24000, 2), ascii('295/80R22.5', 15), B(100), inteiro(KM, 3), inteiro(KM, 3),
      inteiro(FABRICO, 4), inteiro(FABRICO, 4), inteiro(FABRICO + 730 * DIA, 4), zeros(8 + 8 + 8 + 55),
      ...(versao === 2 ? [B(0, PORTUGAL), inteiro(FABRICO, 4)] : [])]);
    return [
      lista(0x19, juntar([
        texto('FABRICANTE SIMULADO'), texto('MORADA SIMULADA'), ascii('SIMULADO', 16), inteiro(1, 4), B(1, 0x26, 6, 0), ascii('0001', 4),
        inteiro(FABRICO, 4), inteiro(FABRICO, 4), ascii('SIMULADO', 16), B(2, 0), ...(versao === 2 ? [ascii('SIMULADO', 12)] : [])])),
      lista(0x20, juntar([inteiro(1, 4), B(1, 0x26, 7, 0), ascii('SIMULADO', 16), inteiro(FABRICO, 4)])), listaVazia(0x21, 28),
      lista(0x0c, calibracao), listaVazia(0x0e, 45), listaVazia(0x17, 20), listaVazia(0x1f, 87),
    ];
  }

  function conteudo(trtp, dia) {
    const versao = trtp >> 4 === 3 ? 2 : 1, agora = Math.floor(Date.now() / 1000);
    const listas = { 1: () => resumo(agora, versao), 2: () => atividades(dia, versao), 3: eventos, 4: () => velocidade(agora), 5: () => tecnicos(versao) }[trtp & 15]();
    return juntar([...listas, ASSINATURA]);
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
