'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = globalThis.Tacografo = require('../web/protocolo.js');
const { RadioWeb } = require('../web/radio.js');
const { Simulador } = require('../web/simulador.js');

const PERIODO = { primeiro: '2026-09-01', ultimo: '2026-09-02' };
const TEMPOS = { entreMensagens: 0, primeirosCreditos: 10 };

for (const comResposta of [true, false]) {
  test(`Web Bluetooth, escrita ${comResposta ? 'com' : 'sem'} resposta`, async () => {
    const tacografo = new Simulador(), interno = tacografo.radio(), canais = {};
    for (const nome of ['fifo', 'creditos']) {
      canais[T.UUID[nome]] = {
        properties: { indicate: true, write: comResposta, writeWithoutResponse: !comResposta },
        addEventListener(_tipo, ouvinte) { this.ouvinte = ouvinte; },
        removeEventListener() { this.ouvinte = null; },
        startNotifications: () => interno.ativar(nome),
        [comResposta ? 'writeValueWithResponse' : 'writeValueWithoutResponse']: dados => interno.escrever(nome, dados),
      };
    }
    const entregar = nome => dados => canais[T.UUID[nome]].ouvinte({ target: { value: new DataView(dados.buffer, dados.byteOffset, dados.byteLength) } });
    await interno.abrir({ fifo: entregar('fifo'), creditos: entregar('creditos') });
    const gatt = {
      connected: true,
      disconnect() { this.connected = false; },
      connect: async () => ({ getPrimaryService: async id => {
        assert.equal(id, T.UUID.servico);
        return { getCharacteristic: async canal => canais[canal] };
      } }),
    };
    const dispositivo = { gatt, addEventListener() {}, removeEventListener() {} };
    const resultado = await new T.Sessao(() => new RadioWeb(dispositivo, () => {}), { tempos: TEMPOS }).descarregar(PERIODO);
    assert.equal(resultado.completa, true);
    assert.equal(gatt.connected, false);
  });
}
