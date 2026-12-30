# O Rodas · Tacógrafos

Aplicação web para descarregar a memória do tacógrafo para o telemóvel, por Bluetooth. Está em fase de testes e é independente: não se liga ao Odoo nem ao Portal do Motorista.

Funciona no Chrome para Android com tacógrafos inteligentes da versão 2 (VDO DTCO 4.1a ou mais recente e Stoneridge SE5000 Smart 2). Não funciona no iPhone, porque o Safari não dá acesso ao Bluetooth.

**Ainda não foi confirmada nenhuma descarga real.** Mantém a recolha habitual e o GloboFleet CC Plus.

## Publicar

A página fica em <https://o-rodas.github.io/orodas-tacografos/>. Cada alteração no ramo `main` é testada e, se passar, publicada pelo GitHub Pages (**Settings › Pages › Source: GitHub Actions**).

Este repositório é público: nunca pôr aqui dados da empresa, dos motoristas ou das viaturas, nem palavras-passe.

A página não guarda nem envia dados. O ficheiro `.DDD` fica só no telemóvel.

## Experimentar sem tacógrafo

Na página, **Experimentar sem tacógrafo** corre uma descarga com um tacógrafo simulado, com ou sem avarias. Funciona em qualquer computador ou telemóvel. O ficheiro tem a estrutura de um verdadeiro, com um motorista e uma viatura inventados e assinaturas inválidas: serve para ver se outros programas aceitam o formato. Não prova que a ligação a um tacógrafo real funciona.

## Primeiro teste

1. Viatura estacionada, ignição ligada, cartão de empresa na ranhura e nada ligado à porta frontal.
2. Emparelhar o telemóvel nas definições de Bluetooth do Android. A página explica como, para cada marca.
3. Abrir a página no Chrome e descarregar um só dia, já completo, em que a viatura tenha trabalhado. É o que vem escolhido.
4. **Se correr bem:** guardar o `.DDD`, abri-lo no GloboFleet CC Plus e comparar com a descarga habitual do mesmo dia.
5. **Se falhar:** carregar em «Guardar o diagnóstico». O ficheiro tem as etapas e os erros, sem dados dos motoristas nem o número do tacógrafo.

O tacógrafo regista cada descarga, mesmo de teste. A data da última recolha completa tem de ser guardada à parte.

## Estado

| Marco | Estado |
| --- | --- |
| Protocolo de descarga | Feito, testado com um tacógrafo simulado |
| Ligação estável num VDO e num Stoneridge | Por confirmar |
| Primeiro `.DDD` real, aberto no GloboFleet | Por confirmar |
| Leitura do `.DDD` e infrações na página | Por fazer |
| Ligação ao Odoo e ao Portal do Motorista | Só depois de tudo o resto estar validado |

## Código

| Ficheiro | Função |
| --- | --- |
| `web/protocolo.js` | Créditos, pacotes, pedidos e montagem do `.DDD` |
| `web/radio.js` | Ligação Bluetooth do navegador |
| `web/app.js`, `web/index.html`, `web/estilo.css` | Página |
| `web/simulador.js` | Tacógrafo simulado, usado na página e nos testes |
| `testes/` | Testes automáticos |

```bash
node --test testes/*.test.cjs
```

Os testes correm no GitHub em cada alteração. **Nunca pôr aqui ficheiros `.DDD` reais:** têm dados pessoais dos motoristas.

## Fontes

- [Smart Tachograph V2: Transport protocol for ITS 1.0](https://transport.ec.europa.eu/system/files/2021-11/smart_tacho_V2_remote_HMI_transport_protocol_specifications_1.0.pdf)
- [Regulamento de Execução (UE) 2016/799, anexo I C, apêndice 7](https://www.legislation.gov.uk/eur/2016/799/annex/1/appendix/7) e [Regulamento de Execução (UE) 2021/1228](https://eur-lex.europa.eu/legal-content/PT/TXT/?uri=CELEX%3A32021R1228)
