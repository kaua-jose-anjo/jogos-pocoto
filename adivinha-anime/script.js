'use strict';
/* ================= UTILIDADES ================= */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nomes = a => [a.t, a.e, ...(a.s || [])].filter(Boolean);
const rngSeed = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/* ================= REDE / SERVIDOR (FIRESTORE + FALLBACK) ================= */
const Rede = {
  canal: null,
  unsub: null,
  sala: null,
  cfgAtual: null,
  clientId: Math.random().toString(36).slice(2, 10),
  nome: 'Jogador' + Math.floor(100 + Math.random() * 900)
};

if (window.fbAuth) {
  fbAuth.onAuthStateChanged(async (user) => {
    if (!user) return;
    Rede.nome = user.displayName || user.email.split('@')[0];
    if (window.fbDb) {
      try {
        const doc = await fbDb.collection('usuarios').doc(user.uid).get();
        if (doc.exists && doc.data().nome) Rede.nome = doc.data().nome;
        const cloudPts = doc.data()?.stats?.animeScore || 0;
        if (cloudPts > recorde()) {
          localStorage.setItem('aa_recorde', cloudPts);
          mostrarRecorde();
        }
      } catch (e) {}
    }
  });
}

function abrirCanalSala(codigo) {
  Rede.sala = codigo;
  if (Rede.canal) { Rede.canal.close(); Rede.canal = null; }
  if (Rede.unsub) { Rede.unsub(); Rede.unsub = null; }

  if (window.fbDb) {
    Rede.unsub = fbDb.collection('salas_anime').doc(codigo).onSnapshot(snap => {
      if (!snap.exists) return;
      const d = snap.data();
      if (d && d.estado && d.estado.clientId !== Rede.clientId) {
        aoReceberEstado(d.estado);
      }
    });
  } else if ('BroadcastChannel' in window) {
    Rede.canal = new BroadcastChannel('aa_sala_' + codigo);
    Rede.canal.onmessage = e => aoReceberEstado(e.data);
  }
}

async function criarSalaOnline(config) {
  const codigo = Math.random().toString(36).slice(2, 8).toUpperCase();
  config.sala = codigo;
  config.seed = Math.floor(Math.random() * 1e9);
  localStorage.setItem('aa_cfg_' + codigo, JSON.stringify(config));

  if (window.fbDb) {
    try {
      await fbDb.collection('salas_anime').doc(codigo).set({
        config,
        criadaEm: firebase.firestore.FieldValue.serverTimestamp()
      });
    } catch (e) { console.error(e); }
  }
  abrirCanalSala(codigo);
  return codigo;
}

async function entrarSalaOnline(codigo) {
  codigo = (codigo || '').trim().toUpperCase();
  if (!codigo) return null;
  let cfg = null;

  if (window.fbDb) {
    try {
      const snap = await fbDb.collection('salas_anime').doc(codigo).get();
      if (snap.exists && snap.data().config) cfg = snap.data().config;
    } catch (e) { console.error(e); }
  }
  if (!cfg) {
    const c = localStorage.getItem('aa_cfg_' + codigo);
    if (c) cfg = JSON.parse(c);
  }
  if (cfg) abrirCanalSala(codigo);
  return cfg;
}

function sincronizarEstadoSala(dados) {
  if (!J || J.cfg.tipo !== 'online') return;
  const payload = { ...dados, nome: Rede.nome, clientId: Rede.clientId, ts: Date.now() };
  if (window.fbDb && Rede.sala) {
    fbDb.collection('salas_anime').doc(Rede.sala).set({ estado: payload }, { merge: true }).catch(() => {});
  } else if (Rede.canal) {
    Rede.canal.postMessage(payload);
  }
}

function aoReceberEstado(d) {
  if (!J || J.cfg.tipo !== 'online' || !J.ativa) return;
  if (d.tipo === 'acerto' && d.rodada === J.rodada) fimRodada('adv', d.nome, d.pontos);
}

function onRoundWin() {
  if (J.pontos > recorde()) localStorage.setItem('aa_recorde', J.pontos);
  mostrarRecorde();
  if (window.PocotoRank) PocotoRank.registrar('animeScore', J.pontos, 'max');
}

const recorde = () => +localStorage.getItem('aa_recorde') || 0;
const mostrarRecorde = () => $('#recorde').textContent = '🏆 Recorde: ' + recorde();

/* ================= DADOS (Jikan API v4 + cache) ================= */
const FALLBACK = [
  ['Shingeki no Kyojin','Attack on Titan','10/47347'],['Death Note','Death Note','9/9453'],
  ['Fullmetal Alchemist: Brotherhood','Fullmetal Alchemist: Brotherhood','1208/94745'],['One Punch Man','One Punch Man','12/76049'],
  ['Naruto','Naruto','13/17405'],['Steins;Gate','Steins;Gate','5/73199'],['Kimetsu no Yaiba','Demon Slayer','1286/99889'],
  ['Cowboy Bebop','Cowboy Bebop','4/19644'],['Hunter x Hunter (2011)','Hunter x Hunter','1337/99013'],
  ['Code Geass: Hangyaku no Lelouch','Code Geass: Lelouch of the Rebellion','5/50331'],['Dragon Ball Z','Dragon Ball Z','1277/142022'],
  ['One Piece','One Piece','6/73245'],['Bleach','Bleach','3/40451'],['Sword Art Online','Sword Art Online','11/39717'],
  ['Boku no Hero Academia','My Hero Academia','10/78745']
].map(([t, e, i], n) => ({ id: 'fb' + n, rank: null, t, e, s: [], img: `https://cdn.myanimelist.net/images/anime/${i}l.jpg` }));

const Cache = {};
Object.keys(localStorage).filter(k => k.startsWith('aap_')).forEach(k => { try { Cache[+k.slice(4)] = JSON.parse(localStorage[k]); } catch (e) {} });
const todos = () => [...Object.values(Cache).flat(), ...FALLBACK];

async function carregarPagina(p) {
  if (Cache[p]) return Cache[p];
  try {
    const r = await fetch(`https://api.jikan.moe/v4/top/anime?filter=bypopularity&page=${p}&limit=25`);
    if (!r.ok) throw 0;
    const j = await r.json();
    const l = j.data.map((a, i) => ({ id: a.mal_id, rank: (p - 1) * 25 + i + 1, t: a.title, e: a.title_english,
      s: (a.titles || []).map(x => x.title), img: a.images?.jpg?.large_image_url || a.images?.jpg?.image_url }));
    try { localStorage.setItem('aap_' + p, JSON.stringify(l)); } catch (e) {}
    return Cache[p] = l;
  } catch (e) { return null; }
}
async function precarregar(a, b) {
  for (let p = Math.ceil(a / 25); p <= Math.ceil(b / 25); p++) { if (Cache[p]) continue; if (!await carregarPagina(p)) break; await sleep(400); }
}
function faixa(cfg, streak) {
  if (cfg.dif === 'survival') { const a = Math.min(950, 1 + streak * 45); return [a, Math.min(1000, a + 49)]; }
  return { facil: [1, 50], medio: [51, 250], dificil: [251, 1000], aleatorio: [1, 1000] }[cfg.dif];
}
async function escolherAnime(rng) {
  const [a, b] = faixa(J.cfg, J.streak);
  for (let t = 0; t < 6; t++) {
    const r = a + Math.floor(rng() * (b - a + 1)), l = await carregarPagina(Math.ceil(r / 25));
    if (!l) break;
    const an = l[(r - 1) % 25];
    if (an && !J.usados.has(an.id)) return an;
  }
  const f = FALLBACK.filter(x => !J.usados.has(x.id));
  return f.length ? f[Math.floor(rng() * f.length)] : FALLBACK[0];
}

/* ================= JOGO ================= */
let J = null;
const BOTS = { facil: { ms: 4500, lim: .7, acerto: .55 }, medio: { ms: 3000, lim: .5, acerto: .75 }, dificil: { ms: 1800, lim: .2, acerto: .92 } };
const pontosAtuais = () => Math.max(5, Math.round(100 * (J.total - J.abertos.size + 1) / J.total));
const msg = t => $('#msg').textContent = t;
const status = t => $('#status').textContent = t;
function limpar() { J.timers.forEach(clearInterval); J.timers = []; }

async function iniciar(cfg) {
  if (cfg.tipo === 'online' && cfg.sala) await entrarSalaOnline(cfg.sala);
  const [a, b] = faixa(cfg, 0), fim = cfg.dif === 'survival' ? 1000 : b;
  precarregar(a, fim);
  if (!cfg.seed) cfg.seed = Math.floor(Math.random() * 1e9);
  J = { cfg, rodada: 0, pontos: 0, advPts: 0, vit: 0, vitAdv: 0, streak: 0, ativa: false, usados: new Set(), timers: [], abertos: new Set() };
  $('#lobby').classList.add('oculto'); $('#fim').classList.add('oculto'); $('#jogo').classList.remove('oculto');
  proximaRodada();
}
async function proximaRodada() {
  J.rodada++; J.ativa = false; limpar(); msg('⏳ Carregando anime...'); status('\u00A0');
  $('#poster').classList.remove('revelado');
  const rng = rngSeed(J.cfg.seed + J.rodada * 97);
  J.anime = await escolherAnime(rng); J.usados.add(J.anime.id);
  const g = J.cfg.grade, n = g * g; J.total = n;

  const centro = (g - 1) / 2;
  J.ordem = [...Array(n).keys()]
    .map(i => {
      const lin = Math.floor(i / g), col = i % g;
      const distCentro = Math.hypot(lin - centro, col - centro);
      return [distCentro + rng() * 1.1, i];
    })
    .sort((x, y) => x[0] - y[0])
    .map(x => x[1]);

  J.abertos = new Set();
  $('#poster img').src = J.anime.img;
  const grade = $('#grade'); grade.style.gridTemplateColumns = `repeat(${g},1fr)`;
  grade.innerHTML = '<div class="tile"></div>'.repeat(n);
  abrirBloco();
  J.ativa = true; J.t = J.cfg.tempo; J.autoC = 0; msg('Quem é esse anime?');
  J.timers.push(setInterval(tick, 1000));
  if (J.cfg.tipo === 'bot') iniciarBot();
  atualizar(); $('#palpite').focus();
}
function tick() {
  if (!J.ativa) return;
  if (J.cfg.tempo > 0 && --J.t <= 0) return fimRodada('tempo');
  if (J.cfg.auto > 0 && ++J.autoC >= J.cfg.auto) { J.autoC = 0; abrirBloco(); }
  atualizar();
}
function abrirBloco() {
  if (J.abertos.size >= J.total) return false;
  const i = J.ordem[J.abertos.size]; J.abertos.add(i);
  $('#grade').children[i].classList.add('aberto'); atualizar(); return true;
}
function iniciarBot() {
  const b = BOTS[J.cfg.bot]; status('🤖 Bot está observando...');
  J.timers.push(setInterval(() => {
    if (!J.ativa) return;
    const cheio = J.abertos.size >= J.total;
    if ((cheio || J.abertos.size / J.total >= b.lim) && Math.random() < .5) {
      if (Math.random() < b.acerto || cheio && Math.random() < .8) { status('🤖 Bot acertou o palpite!'); fimRodada('bot'); }
      else { status('❌ Bot errou o palpite!'); abrirBloco(); }
    } else if (abrirBloco()) status('🤖 Bot revelou um bloco!');
  }, b.ms));
}
function atualizar() {
  const c = J.cfg, adv = c.tipo === 'bot' ? '🤖 Bot' : '👥 Adversário';
  $('#i-rodada').textContent = 'Rodada ' + J.rodada + (isFinite(c.rodadas) ? '/' + c.rodadas : '');
  $('#i-tempo').textContent = '⏱ ' + (c.tempo > 0 ? J.t + 's' : '∞');
  $('#i-valor').textContent = '💰 ' + pontosAtuais();
  $('#placar').textContent = 'Você: ' + J.pontos + (c.tipo === 'bot' || c.tipo === 'online' ? ` | ${adv}: ${J.advPts}` : '') + (c.dif === 'survival' ? ' | 🔥 ' + J.streak : '');
}
function palpitar(txt) {
  if (!J || !J.ativa) return;
  const g = norm(txt); if (!g) return;
  $('#palpite').value = ''; fecharSugestoes();
  if (nomes(J.anime).some(n => norm(n) === g)) fimRodada('jog');
  else { msg('❌ Errou! Um bloco foi revelado.'); abrirBloco(); }
}
function fimRodada(res, nome, pts) {
  if (!J.ativa) return;
  J.ativa = false; limpar();
  $$('.tile').forEach(t => t.classList.add('aberto'));
  $('#poster').classList.add('revelado');
  const tit = J.anime.e || J.anime.t; let m;
  if (res === 'jog') {
    const p = pontosAtuais(); J.pontos += p; J.vit++; J.streak++;
    onRoundWin(p); sincronizarEstadoSala({ tipo: 'acerto', rodada: J.rodada, pontos: p });
    m = `✅ Acertou! +${p} pts — ${tit}`;
  } else if (res === 'bot') { J.vitAdv++; J.advPts += pontosAtuais(); m = `🤖 O Bot venceu a rodada — ${tit}`; }
  else if (res === 'adv') { J.vitAdv++; J.advPts += pts; m = `🏁 ${nome} acertou primeiro — ${tit}`; }
  else m = `⌛ Rodada perdida — era ${tit}`;
  msg(m); atualizar();
  const c = J.cfg, need = Math.ceil(c.rodadas / 2);
  const acabou = c.dif === 'survival' ? res !== 'jog'
    : (c.tipo === 'bot' && (J.vit >= need || J.vitAdv >= need)) || J.rodada >= c.rodadas;
  setTimeout(() => acabou ? fimJogo() : proximaRodada(), 2800);
}
function fimJogo() {
  const c = J.cfg; let titulo = '🏁 Fim de jogo', txt = `Pontos: ${J.pontos} | Acertos: ${J.vit}`;
  if (c.dif === 'survival') txt += ` | Sequência: ${J.streak}`;
  else if (c.tipo === 'bot' || c.tipo === 'online') {
    titulo = J.vit > J.vitAdv ? '🏆 Você venceu!' : J.vit < J.vitAdv ? '😢 Você perdeu' : '🤝 Empate';
    txt += ` | Adversário: ${J.advPts} pts (${J.vitAdv} rodadas)`;
  }
  $('#fim-titulo').textContent = titulo; $('#fim-texto').textContent = txt; $('#fim').classList.remove('oculto');
}
function voltarLobby() { if (J) limpar(); J = null; $('#fim').classList.add('oculto'); $('#jogo').classList.add('oculto'); $('#lobby').classList.remove('oculto'); }

/* ================= AUTOCOMPLETE ================= */
const inp = $('#palpite'), ul = $('#sugestoes'); let itens = [], sel = -1;
const rotulo = a => a.e || a.t;
function fecharSugestoes() { ul.innerHTML = ''; itens = []; sel = -1; }
function marcar() { [...ul.children].forEach((li, i) => li.classList.toggle('sel', i === sel)); }
inp.addEventListener('input', () => {
  const q = norm(inp.value); if (q.length < 2) return fecharSugestoes();
  const vistos = new Set();
  itens = todos().filter(a => !vistos.has(a.id) && nomes(a).some(n => norm(n).includes(q)) && vistos.add(a.id)).slice(0, 8);
  sel = -1; ul.innerHTML = '';
  itens.forEach(a => { const li = document.createElement('li'); li.textContent = rotulo(a);
    li.onmousedown = e => { e.preventDefault(); palpitar(rotulo(a)); }; ul.appendChild(li); });
});
inp.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(itens.length - 1, sel + 1); marcar(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(-1, sel - 1); marcar(); }
  else if (e.key === 'Enter') palpitar(sel >= 0 ? rotulo(itens[sel]) : inp.value);
  else if (e.key === 'Escape') fecharSugestoes();
});
inp.addEventListener('blur', () => setTimeout(fecharSugestoes, 150));

/* ================= LOBBY / EVENTOS ================= */
$$('.aba').forEach(b => b.onclick = () => {
  $$('.aba').forEach(x => x.classList.toggle('ativa', x === b));
  ['solo', 'bot', 'sala'].forEach(k => $('#p-' + k).classList.toggle('oculto', k !== b.dataset.aba));
});
$('#ini-solo').onclick = () => { const d = $('#solo-dif').value;
  iniciar({ tipo: 'solo', dif: d, grade: 5, tempo: d === 'survival' ? 60 : 0, rodadas: d === 'survival' ? Infinity : 5, auto: 0 }); };
$('#ini-bot').onclick = () => iniciar({ tipo: 'bot', dif: $('#bot-dif').value, grade: 5, tempo: 0, rodadas: +$('#bot-rod').value, auto: 0, bot: $('#bot-nivel').value });

const lerSala = () => ({ tipo: $('#s-tipo').value, bot: $('#s-bot').value, dif: $('#s-dif').value, grade: +$('#s-grade').value,
  tempo: +$('#s-tempo').value, rodadas: +$('#s-rodadas').value, auto: +$('#s-auto').value, sala: null, seed: null });
const linkSala = c => location.href.split('?')[0] + '?' + new URLSearchParams({ sala: c.sala, modo: 'online', dif: c.dif, grade: c.grade,
  tempo: c.tempo, rodadas: c.rodadas, auto: c.auto, seed: c.seed, bot: c.bot });
function atualizarCamposSala() {
  const t = $('#s-tipo').value;
  $('#box-bot').classList.toggle('oculto', t !== 'bot'); $('#box-online').classList.toggle('oculto', t !== 'online');
}
async function gerarSala() {
  const c = lerSala();
  await criarSalaOnline(c);
  Rede.cfgAtual = c;
  $('#s-link').value = linkSala(c);
  $('#s-codigo').value = c.sala;
}
function preencherSala(c) {
  $('#s-tipo').value = c.tipo; $('#s-bot').value = c.bot || 'medio'; $('#s-dif').value = c.dif; $('#s-grade').value = c.grade;
  $('#s-tempo').value = c.tempo; $('#s-rodadas').value = c.rodadas; $('#s-auto').value = c.auto; atualizarCamposSala();
  if (c.sala) { $('#s-codigo').value = c.sala; $('#s-link').value = linkSala(c); }
}
$('#s-tipo').onchange = atualizarCamposSala;
$$('#p-sala select').forEach(s => s.addEventListener('change', () => { if (s.id !== 'tipo') Rede.cfgAtual = null; }));
$('#s-gerar').onclick = gerarSala;
$('#s-copiar').onclick = async () => {
  if (!$('#s-link').value) await gerarSala();
  navigator.clipboard?.writeText($('#s-link').value);
  $('#s-copiar').textContent = 'Copiado ✔';
  setTimeout(() => $('#s-copiar').textContent = 'Copiar link', 1500);
};
$('#s-entrar').onclick = async () => {
  const c = await entrarSalaOnline($('#s-codigo').value);
  if (c) {
    Rede.cfgAtual = c;
    preencherSala(c);
    $('#aviso-convite').textContent = '✅ Entrou na sala ' + c.sala;
    $('#aviso-convite').classList.remove('oculto');
  } else {
    alert('Sala não encontrada. Verifique o código.');
  }
};
$('#s-iniciar').onclick = async () => {
  let c = lerSala();
  if (c.tipo === 'online') {
    if (!Rede.cfgAtual) await gerarSala();
    c = { ...Rede.cfgAtual, tipo: 'online' };
  }
  iniciar(c);
};
$('#b-revelar').onclick = () => { if (J?.ativa) { abrirBloco(); } };
$('#b-desistir').onclick = () => fimRodada('desistiu');
$('#b-enviar').onclick = () => palpitar(inp.value);
$('#fim-again').onclick = () => iniciar({ ...J.cfg, seed: J.cfg.tipo === 'online' ? J.cfg.seed : null });
$('#fim-lobby').onclick = voltarLobby;

/* ================= INICIALIZAÇÃO (link de convite) ================= */
mostrarRecorde();
const P = new URLSearchParams(location.search);
if (P.get('sala')) {
  const c = { tipo: 'online', sala: P.get('sala').toUpperCase(), seed: +P.get('seed') || 1, dif: P.get('dif') || 'aleatorio', grade: +P.get('grade') || 5,
    tempo: +P.get('tempo') || 0, rodadas: +P.get('rodadas') || 3, auto: +P.get('auto') || 0, bot: P.get('bot') || 'medio' };
  Rede.cfgAtual = c; $$('.aba')[2].click(); preencherSala(c);
  $('#aviso-convite').textContent = '🎉 Convite para a sala ' + c.sala + '. Clique em "Iniciar partida" para entrar.';
  $('#aviso-convite').classList.remove('oculto');
}