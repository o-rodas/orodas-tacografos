'use strict';

const VERSAO = '0.8.0';
const $ = id => document.getElementById(id);
const suportado = Boolean(window.isSecureContext && navigator.bluetooth);
const agora = () => new Date().toISOString();

let sessao = null, ficheiro = null, diagnostico = null, aDescarregar = false;

/** Tira do diagnóstico o que identifica o equipamento. */
const semIdentificacao = texto => texto
  .replace(/(DTCO|SE5000)[- ]?[a-z0-9]+/gi, '$1')
  .replace(/(?:[0-9a-f]{2}:){5}[0-9a-f]{2}/gi, 'endereço Bluetooth');

function registar(texto) {
  const entrada = { hora: agora(), texto: semIdentificacao(texto) };
  diagnostico.registo.push(entrada);
  const linha = document.createElement('li');
  linha.textContent = `${entrada.hora.slice(11, 19)} · ${entrada.texto}`;
  $('registo').append(linha);
}

function mostrarEstado(texto, classe = '') {
  $('estado').textContent = texto;
  $('estado').className = `etiqueta ${classe}`;
}

function atualizar() {
  let valido = false;
  try {
    const total = Tacografo.dias($('primeiro').value, $('ultimo').value).length;
    $('periodo').textContent = total === 1 ? '1 dia, na hora UTC do tacógrafo' : `${total} dias, na hora UTC do tacógrafo`;
    valido = true;
  } catch (erro) {
    $('periodo').textContent = erro.message;
  }
  for (const id of ['primeiro', 'ultimo', 'velocidade', 'confirmo', 'cenario']) $(id).disabled = aDescarregar;
  $('descarregar').hidden = aDescarregar;
  $('descarregar').disabled = !valido || !suportado || !$('confirmo').checked;
  $('simular').disabled = aDescarregar || !valido;
  $('interromper').hidden = !aDescarregar || !sessao;
  $('guardar').hidden = !ficheiro;
  $('diagnostico').disabled = aDescarregar;
}

function mostrarContadores() {
  const c = sessao?.contadores;
  $('contadores').textContent = c?.blocos ? `${c.blocos} blocos · ${Math.round(c.bytes / 1024).toLocaleString('pt-PT')} kB` : '';
}

function guardar(nome, dados) {
  const ligacao = document.createElement('a');
  ligacao.href = URL.createObjectURL(new Blob([dados], { type: nome.endsWith('.json') ? 'application/json' : 'application/octet-stream' }));
  ligacao.download = nome;
  ligacao.click();
  setTimeout(() => URL.revokeObjectURL(ligacao.href), 60000);
}

/** Os erros do navegador vêm em inglês e sem contexto. */
const explicar = erro => erro.name === 'ErroTacografo' ? erro.message : `A ligação Bluetooth falhou (${erro.message}).`;

function conselho() {
  const c = sessao?.contadores;
  if (!c || !c.creditosRecebidos) {
    return 'Confirma que o cartão de empresa está na ranhura e que o telemóvel e o tacógrafo mostraram o mesmo código de seis dígitos.'
      + ' Fecha outras aplicações de tacógrafo e tira o que estiver ligado à porta frontal: com ela em uso, o tacógrafo não descarrega por Bluetooth.'
      + ' Se continuar a falhar, guarda o diagnóstico.';
  }
  return 'Mantém o telemóvel perto do tacógrafo e tenta novamente. Se voltar a falhar, guarda o diagnóstico.';
}

async function escolherRadio() {
  const dispositivo = await navigator.bluetooth.requestDevice({
    filters: [{ services: [Tacografo.UUID.servico] }, { namePrefix: 'DTCO' }, { namePrefix: 'SE5000' }],
    optionalServices: [Tacografo.UUID.servico],
  });
  diagnostico.modelo = /^DTCO/i.test(dispositivo.name) ? 'VDO' : /^SE5000/i.test(dispositivo.name) ? 'Stoneridge' : 'Outro';
  return () => new RadioWeb(dispositivo, registar);
}

function prepararSimulacao() {
  const tacografo = new Simulacao.Simulador({ avaria: $('cenario').value, mtu: 247, atraso: 120 });
  return () => tacografo.radio();
}

async function descarregar(simulacao) {
  if (ficheiro && !ficheiro.guardado
      && !confirm('O último ficheiro ainda não foi guardado. Queres perdê-lo e fazer outra descarga?')) return;
  const pedido = { primeiro: $('primeiro').value, ultimo: $('ultimo').value, velocidade: $('velocidade').checked };
  ficheiro = sessao = null;
  aDescarregar = true;
  diagnostico = { versao: VERSAO, inicio: agora(), navegador: navigator.userAgent, simulacao, ...pedido, registo: [] };
  $('registo').replaceChildren();
  $('resultado').hidden = false;
  $('simulado').hidden = !simulacao;
  $('etapa').textContent = 'Escolher o tacógrafo';
  $('nota').textContent = 'Mantém o ecrã ligado e esta página aberta.';
  $('progresso').value = 0;
  mostrarEstado('A ligar');
  mostrarContadores();
  atualizar();

  let bloqueioDoEcra = null;
  try {
    const criarRadio = simulacao ? prepararSimulacao() : await escolherRadio();
    sessao = new Tacografo.Sessao(criarRadio, {
      registar,
      relatar(nome, posicao, total) {
        diagnostico.etapa = nome;
        registar(nome);
        $('etapa').textContent = nome;
        $('progresso').max = total;
        $('progresso').value = posicao;
        if (posicao >= 3) mostrarEstado('A receber');
        mostrarContadores();
      },
    });
    diagnostico.contadores = sessao.contadores;
    atualizar();
    bloqueioDoEcra = await navigator.wakeLock?.request('screen').catch(() => null);
    const resultado = await sessao.descarregar(pedido);
    concluir(resultado, pedido, simulacao);
  } catch (erro) {
    const cancelado = erro.name === 'NotFoundError' && !sessao;
    diagnostico.resultado = 'falhou';
    registar(`${erro.name} · ${erro.message}`);
    mostrarEstado(cancelado ? 'Por ligar' : 'Falhou', cancelado ? '' : 'erro');
    $('etapa').textContent = cancelado ? 'Nenhum tacógrafo escolhido' : 'A descarga não foi feita';
    $('nota').textContent = cancelado ? 'Carrega em descarregar e escolhe o tacógrafo na lista.' : `${explicar(erro)} ${conselho()}`;
  } finally {
    bloqueioDoEcra?.release().catch(() => {});
    diagnostico.fim = agora();
    aDescarregar = false;
    mostrarContadores();
    atualizar();
    $('resultado').scrollIntoView({ block: 'nearest' });
  }
}

function concluir(resultado, pedido, simulacao) {
  const parcial = resultado.completa ? '' : '_PARCIAL';
  const momento = agora().replace(/\D/g, '');
  ficheiro = { nome: `${simulacao ? 'SIMULACAO' : 'M'}_${momento.slice(0, 8)}_${momento.slice(8, 12)}_${pedido.primeiro}_${pedido.ultimo}${parcial}.DDD`, dados: resultado.dados };
  diagnostico.resultado = resultado.completa ? 'completa' : 'incompleta';
  diagnostico.semDados = resultado.semDados;
  const faltam = resultado.semDados.length ? ` O tacógrafo não tem registos de: ${resultado.semDados.join(', ')}.` : '';
  if (resultado.completa) {
    mostrarEstado('Concluída', 'certo');
    $('etapa').textContent = 'Descarga concluída';
    $('nota').textContent = `Guarda o ficheiro antes de saíres desta página.${faltam}`;
  } else {
    mostrarEstado('Incompleta', 'aviso');
    $('etapa').textContent = 'A descarga parou a meio';
    $('nota').textContent = `${explicar(resultado.erro)} O que já chegou está assinado e pode ser usado, mas repete a descarga: esta não cumpre a obrigação legal.${faltam}`;
  }
}

const hoje = agora().slice(0, 10);
$('primeiro').value = $('ultimo').value = Tacografo.data(Date.parse(hoje) / 1000 - 86400); // um só dia, já completo
for (const id of ['primeiro', 'ultimo']) {
  $(id).max = hoje;
  $(id).addEventListener('change', atualizar);
}
$('confirmo').addEventListener('change', atualizar);
$('descarregar').addEventListener('click', () => descarregar(false));
$('simular').addEventListener('click', () => descarregar(true));
$('interromper').addEventListener('click', () => sessao?.interromper());
$('guardar').addEventListener('click', () => {
  guardar(ficheiro.nome, ficheiro.dados);
  ficheiro.guardado = true;
});
$('diagnostico').addEventListener('click', () => guardar(
  `diagnostico_${diagnostico.inicio.replace(/\D/g, '').slice(0, 14)}.json`, new TextEncoder().encode(JSON.stringify(diagnostico, null, 2))));
window.addEventListener('beforeunload', evento => {
  if (aDescarregar || (ficheiro && !ficheiro.guardado)) evento.preventDefault();
});
window.addEventListener('pagehide', () => aDescarregar && sessao?.interromper());

$('versao').textContent = VERSAO;
if (!suportado) {
  $('alerta').hidden = false;
  $('alerta').textContent = 'Este navegador não consegue ligar ao tacógrafo. Abre a página no Chrome de um telemóvel Android. No iPhone não é possível. Podes experimentar sem tacógrafo em qualquer aparelho.';
  mostrarEstado('Indisponível', 'erro');
}
atualizar();
