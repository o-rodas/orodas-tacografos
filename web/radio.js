'use strict';

/** Ligação pelo navegador (Web Bluetooth: Chrome no Android e no computador). */
class RadioWeb {
  constructor(dispositivo, registar) {
    this.dispositivo = dispositivo;
    this.registar = registar;
    this.canais = {};
    this.ouvintes = {};
  }

  async abrir(receber) {
    const gatt = this.dispositivo.gatt;
    this.aoDesligar = () => receber.falha(new Tacografo.ErroTacografo('A ligação Bluetooth caiu.', { repetivel: true }));
    this.dispositivo.addEventListener('gattserverdisconnected', this.aoDesligar);
    const servidor = await gatt.connect();
    if (this.fechado) {
      servidor.disconnect();
      throw new Tacografo.ErroTacografo('Ligação cancelada.');
    }
    this.registar('Ligação GATT estabelecida');
    const servico = await servidor.getPrimaryService(Tacografo.UUID.servico);
    for (const nome of ['fifo', 'creditos']) {
      const canal = await servico.getCharacteristic(Tacografo.UUID[nome]);
      const p = canal.properties;
      this.registar(`${nome}: ${p.write ? 'escrita com resposta' : 'escrita sem resposta'}, ${p.indicate ? 'indicações' : 'notificações'}`);
      if (!(p.indicate || p.notify) || !(p.write || p.writeWithoutResponse)) {
        throw new Tacografo.ErroTacografo('O canal de descarga deste tacógrafo não é compatível.');
      }
      this.ouvintes[nome] = evento => {
        const valor = evento.target.value;
        receber[nome](new Uint8Array(valor.buffer, valor.byteOffset, valor.byteLength).slice());
      };
      canal.addEventListener('characteristicvaluechanged', this.ouvintes[nome]);
      this.canais[nome] = canal;
    }
  }

  ativar(nome) {
    return this.canais[nome].startNotifications();
  }

  escrever(nome, dados) {
    const canal = this.canais[nome];
    return canal.properties.write ? canal.writeValueWithResponse(dados) : canal.writeValueWithoutResponse(dados);
  }

  fechar() {
    if (this.fechado) return;
    this.fechado = true;
    for (const [nome, canal] of Object.entries(this.canais)) {
      canal.removeEventListener('characteristicvaluechanged', this.ouvintes[nome]);
    }
    if (this.aoDesligar) this.dispositivo.removeEventListener('gattserverdisconnected', this.aoDesligar);
    if (this.dispositivo.gatt.connected) this.dispositivo.gatt.disconnect();
  }
}

if (typeof module !== 'undefined') module.exports = { RadioWeb };
