'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../web/protocolo.js');
const { Simulador, lista } = require('../web/simulador.js');
const { bytes: B, juntar } = T;

const PERIODO = { primeiro: '2026-09-01', ultimo: '2026-09-03' };
const TEMPOS = { primeirosCreditos: 15, creditos: 60, escrita: 60, resposta: 60, ligar: 60, ativar: 60, antesDeRepetir: 1, entreMensagens: 0 };
const hex = dados => Buffer.from(dados).toString('hex');

function preparar(opcoes) {
  const tacografo = new Simulador(opcoes), registo = [];
  const sessao = new T.Sessao(() => tacografo.radio(), { tempos: TEMPOS, registar: texto => registo.push(texto) });
  return { tacografo, sessao, registo };
}

test('mensagens iguais aos exemplos do apêndice 7', () => {
  assert.equal(hex(T.codificar([0x81])), '81eef081e0');
  assert.equal(hex(T.codificar([0x10, 0x81])), '80eef0021081f1');
  assert.equal(hex(T.codificar([0x35, 0, 0, 0, 0, 0, 255, 255, 255, 255])), '80eef00a350000000000ffffffff99');
  assert.equal(hex(T.codificar([0x36, 0x00])), '80eef002360096');
  assert.equal(hex(T.codificar([0x37])), '80eef0013796');
  assert.equal(hex(T.codificar([0x82])), '80eef00182e1');
  assert.deepEqual(T.descodificar(B(0x80, 0xf0, 0xee, 3, 0xc1, 0xea, 0x8f, 0x9b)), B(0xc1, 0xea, 0x8f));
});

for (const [nome, opcoes] of Object.entries({
  'MTU mínimo': {}, 'MTU grande': { mtu: 247 }, 'tacógrafo dá créditos primeiro': { creditosPrimeiro: true },
  'respostas pendentes': { avaria: 'pendente' }, 'tacógrafo ocupado': { avaria: 'ocupado' }, 'duas falhas ao ligar': { falhas: 2 },
  'fim não confirmado': { avaria: 'fim' },
})) {
  test(`descarga completa: ${nome}`, async () => {
    const { tacografo, sessao } = preparar(opcoes);
    const resultado = await sessao.descarregar({ ...PERIODO, velocidade: true });
    assert.equal(resultado.completa, true);
    assert.deepEqual(resultado.dados, juntar(tacografo.esperado));
    assert.deepEqual(tacografo.pedidos.filter(p => p.startsWith('36')).map(p => p.slice(2, 4)), ['00', '31', '32', '32', '32', '33', '24', '35']);
    assert.deepEqual([...resultado.dados.slice(0, 2)], [0x76, 0x31], 'o ficheiro começa pelo resumo');
    assert(tacografo.fechado);
    assert.equal(tacografo.ligacoes, 1 + (opcoes.falhas || 0));
  });
}

test('tacógrafo da versão 1 usa os pedidos 21 a 25', async () => {
  const { tacografo, sessao } = preparar({ versao: 1 });
  const resultado = await sessao.descarregar(PERIODO);
  assert.equal(resultado.completa, true);
  assert.deepEqual([...resultado.dados.slice(0, 2)], [0x76, 0x21]);
  assert.deepEqual(tacografo.pedidos.filter(p => p.startsWith('36')).map(p => p.slice(2, 4)), ['00', '21', '22', '22', '22', '23', '25']);
});

test('um dia sem registos não estraga a descarga', async () => {
  const { sessao } = preparar({ avaria: 'diaVazio' });
  const resultado = await sessao.descarregar(PERIODO);
  assert.equal(resultado.completa, true);
  assert.deepEqual(resultado.semDados, ['2026-09-02']);
});

test('se a ligação cair a meio, ficam os blocos já recebidos', async () => {
  const { tacografo, sessao } = preparar({ avaria: 'quebra' });
  const resultado = await sessao.descarregar(PERIODO);
  assert.equal(resultado.completa, false);
  assert.match(resultado.erro.message, /perdida/);
  assert.deepEqual(resultado.dados, juntar(tacografo.esperado));
  assert.equal(tacografo.ligacoes, 1, 'depois de começar não se repete sozinha');
});

for (const [avaria, mensagem, ligacoes] of [
  ['indicacoes', /NotSupported/, 3], ['escritaPresa', /escrita no canal creditos/, 3], ['semCreditos', /créditos do tacógrafo/, 3],
  ['recusa', /recusou ou fechou/, 3], ['soma', /soma de controlo/, 1], ['semAssinatura', /assinatura/, 1],
]) {
  test(`falha sem dados: ${avaria}`, async () => {
    const { tacografo, sessao } = preparar({ avaria });
    await assert.rejects(sessao.descarregar(PERIODO), mensagem);
    assert(tacografo.fechado);
    assert.equal(tacografo.ligacoes, ligacoes);
  });
}

for (const [avaria, mensagem] of [['dataErrada', /dia pedido/], ['contador', /Falta uma parte/]]) {
  test(`dados errados não entram no ficheiro: ${avaria}`, async () => {
    const { sessao } = preparar({ avaria });
    const resultado = await sessao.descarregar(PERIODO).catch(erro => ({ completa: false, erro }));
    assert.equal(resultado.completa, false);
    assert.match(resultado.erro.message, mensagem);
  });
}

test('interromper', async () => {
  const { tacografo, sessao } = preparar({ avaria: 'semCreditos' });
  const descarga = sessao.descarregar(PERIODO);
  setTimeout(() => sessao.interromper(), 25);
  await assert.rejects(descarga, /interrompida/);
  assert.equal(tacografo.ligacoes, 1);
});

test('pacotes fora de ordem', () => {
  const recetor = new T.Recetor();
  recetor.receber(B(3, 1, 0x80));
  assert.throws(() => recetor.receber(B(0, 3, 4)), /fora de ordem/);
});

test('bloco que acaba exatamente no limite da submensagem', async () => {
  const sessao = new T.Sessao(() => null);
  const dados = juntar([lista(0x12, new Uint8Array(177)), lista(0x08, new Uint8Array(64))]);
  assert.equal(dados.length, 251);
  const pedidos = [];
  sessao.pedir = async comando => {
    pedidos.push(comando);
    return pedidos.length === 1 ? B(0x76, 0x24, 0, 1, ...dados) : B(0x76, 0x24, 0, 2);
  };
  assert.deepEqual(await sessao.transferir(0x24), dados);
  assert.deepEqual(pedidos, [[0x36, 0x24], [0x83, 0x76, 0, 2]]);
});

test('datas', () => {
  assert.equal(T.dias('2026-01-01', '2026-03-31').length, 90);
  assert.throws(() => T.dias('2026-01-01', '2026-04-01'));
  assert.throws(() => T.dias('2026-01-02', '2026-01-01'));
  assert.throws(() => T.dias('2026-01-01', '2999-01-01'));
  assert.throws(() => T.dias('', '2026-01-01'));
});
