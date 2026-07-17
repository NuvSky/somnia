/* ============================================================
   SOMNIA — 一台可以进入语言深处的梦境机器
   原生 JavaScript + Three.js（CDN ES Module，动态加载可降级）
   ============================================================ */

'use strict';

const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

/* ---------------- DOM ---------------- */

const $ = (id) => document.getElementById(id);

const dom = {
  intro: $('intro'),
  form: $('intro-form'),
  input: $('sentence-input'),
  inputError: $('input-error'),
  loading: $('loading'),
  loadingText: $('loading-text'),
  hud: $('hud'),
  sessionId: $('session-id'),
  backBtn: $('back-btn'),
  hints: $('hints'),
  depthValue: $('depth-value'),
  listenBtn: $('listen-btn'),
  echoPanel: $('echo-panel'),
  echoText: $('echo-text'),
  echoOrigin: $('echo-origin'),
  driftBtn: $('drift-btn'),
  restartBtn: $('restart-btn'),
  fallbackNotice: $('fallback-notice'),
  errorBox: $('error-box'),
  errorMessage: $('error-message'),
  retryBtn: $('retry-btn'),
  canvasWrap: $('canvas-wrap'),
};

/* ---------------- 状态机 ---------------- */

const State = { INTRO: 'intro', LOADING: 'loading', DREAM: 'dream', ECHO: 'echo' };
let state = State.INTRO;

/* ---------------- 工具：哈希与随机 ---------------- */

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 梦境配置：同一句话，同一个梦 ---------------- */

function buildDreamConfig(sentence) {
  const hash = fnv1a(sentence);
  const rand = mulberry32(hash);

  const isMobile = matchMedia('(max-width: 640px), (pointer: coarse)').matches;

  const kw = {
    rain: sentence.includes('雨'),
    sea: sentence.includes('海'),
    home: sentence.includes('家'),
    farewell: /离开|再见|消失/.test(sentence),
    love: /爱|喜欢|想念/.test(sentence),
    fear: /害怕|孤独/.test(sentence),
    dream: sentence.includes('梦'),
  };

  // 主色：深海蓝 → 低饱和紫
  let primaryHue = 212 + rand() * 38;      // 212–250
  let secondaryHue = (primaryHue + 35 + rand() * 45) % 360;
  let warmth = 0.12 + rand() * 0.15;        // 琥珀光强度
  let darkness = 0;                          // 额外压暗
  let fogDensity = 0.014 + rand() * 0.006;
  let textDistance = 1;                      // 文字散布距离系数

  if (kw.rain) { primaryHue = 205 + rand() * 12; secondaryHue = 222; }
  if (kw.dream) { primaryHue = 258 + rand() * 22; secondaryHue = 288; }
  if (kw.home) warmth += 0.35;
  if (kw.love) { warmth += 0.28; secondaryHue = 350; }
  if (kw.fear) { primaryHue = 210 + rand() * 10; fogDensity += 0.012; warmth *= 0.4; }
  if (kw.farewell) { darkness = 0.45; textDistance = 1.55; fogDensity += 0.006; warmth *= 0.5; }

  const starCount = Math.round((isMobile ? 620 : 1650) + rand() * (isMobile ? 280 : 650));
  const fogCount = Math.round((isMobile ? 260 : 560) + rand() * (isMobile ? 120 : 260));

  return {
    hash,
    session: String(100 + (hash % 900)),     // DREAM SESSION 100–999
    primaryHue,
    secondaryHue,
    warmth,
    darkness,
    fogDensity,
    textDistance,
    starCount,
    fogCount,
    camSpeed: 0.85 + rand() * 0.9,           // 摄像机前进速度
    spread: 13 + rand() * 6,                 // 文字横向散布
    swirl: kw.dream ? 1 : 0,
    wave: kw.sea ? 1 : 0,
    fall: kw.rain ? 1 : 0,
    kw,
  };
}

/* ---------------- 梦境回声：离线语义候选 + 近期防重复 ---------------- */

const ECHO_HISTORY_KEY = 'somnia.echo-history.v1';
const MAX_ECHO_HISTORY_SENTENCES = 20;
const MAX_ECHO_HISTORY_PER_SENTENCE = 96;

const GENERAL_ECHOES = [
  '有些话被记住，不是因为它完整，而是因为它没有结尾。',
  '你输入的是一句话，梦境听见的却是另一件事。',
  '如果时间再次经过这里，你会改变这句话吗？',
  '有些记忆没有消失，只是失去了可以返回的入口。',
  '这句话停在这里，也许是在等你承认另一件事。',
  '你记住的是它的声音，还是说出它时的那个人？',
  '梦没有替你回答，只把被忽略的部分放得更近。',
  '也许真正留下来的，从来不是这句话本身。',
  '当一句话被反复想起，它还属于过去吗？',
  '你把它交给了梦，梦却没有把它原样还给你。',
  '有些答案不是没有出现，只是没有使用语言。',
  '这句话像一扇没有关严的门，风一直从那里经过。',
  '你以为自己在回忆，其实也在重新选择。',
  '如果它终于被说完，你还会想要留住它吗？',
  '梦境看见的，是这句话背后那一小段沉默。',
  '它之所以仍在，也许是因为你还没有走到它的尽头。',
];

const ECHO_CATEGORIES = [
  {
    pattern: /离开|再见|告别|消失|失去|最后|没见过|不见了|走了/,
    echoes: [
      '告别真正发生的时刻，也许比最后一次见面更晚。',
      '你没有说出口的再见，后来去了哪里？',
      '离开的究竟是那个人，还是当时的你？',
      '有些人走出了生活，却没有走出一句话。',
      '最后一次见面之所以漫长，是因为后来一直没有下一次。',
      '你记得离开的方向，却未必记得自己为何停在原地。',
      '有些消失没有声音，只让熟悉的世界突然少了一部分。',
      '也许你想回去的，不是那天，而是还没告别的自己。',
    ],
  },
  {
    pattern: /想念|思念|喜欢|爱|舍不得|牵挂|名字/,
    echoes: [
      '你想念的，也许不只是一个人。',
      '想念把一个人留在远处，也把当时的你留在原地。',
      '你还记得那个名字，是因为它曾经回答过你吗？',
      '有些喜欢没有消失，只是不再寻找被听见的机会。',
      '你舍不得的，究竟是那个人，还是被他看见时的自己？',
      '思念没有方向，所以每一条路看起来都像返回。',
      '爱离开以后，习惯仍会替它守着原来的位置。',
      '也许你反复想起的，是那段关系里没有完成的自己。',
    ],
  },
  {
    pattern: /等待|等你|等我|回来|以后|答应|来不及|还在等/,
    echoes: [
      '你等待的是一个人，还是一个答案？',
      '等待最安静的部分，是你不知道它何时已经结束。',
      '有些约定没有失效，只是再也没人提起日期。',
      '你说还在等，也许只是没有决定该往哪里走。',
      '回来是一种方向，还是一句迟到太久的话？',
      '来不及说出的部分，为什么总比说出口的更长？',
      '也许那个人没有迟到，只是去了另一个时间里。',
      '等待把门留着，也让离开变得不够彻底。',
    ],
  },
  {
    pattern: /忘记|记得|记住|回忆|从前|曾经|梦见|再也没有/,
    echoes: [
      '如果真的忘记了，为什么这句话还在这里？',
      '记忆没有保存全部，只留下了你最不愿松开的部分。',
      '你记得那句话，却可能已经忘了当时的声音。',
      '有些回忆不是过去，而是一间偶尔亮灯的房间。',
      '遗忘没有带走它，只改变了它再次出现的方式。',
      '你反复确认的，也许不是记忆，而是自己是否真的经历过。',
      '梦见一个人时，是记忆来访，还是你暂时回去了？',
      '再也没有发生的事，为什么仍像明天一样靠近？',
    ],
  },
  {
    pattern: /那年|那天|当时|后来|以前|曾经|时间|小时候|冬天|夏天|春天|秋天/,
    echoes: [
      '时间向前走了，但这句话仍停在当时。',
      '后来发生了很多事，为什么偏偏那一刻没有变旧？',
      '你说的是那一天，梦境听见的却是这些年。',
      '过去并没有回来，只是你再次站到了它的光里。',
      '有些年份已经结束，却没有从人的身体里离开。',
      '如果当时的你看见现在，会认出这份沉默吗？',
      '季节已经经过很多次，那句话为什么仍保持原来的温度？',
      '也许遗憾不是想改变过去，而是想再理解一次当时。',
    ],
  },
  {
    pattern: /孤独|一个人|害怕|恐惧|黑暗|没人|沉默|安静/,
    echoes: [
      '孤独不是周围没有人，而是这句话找不到可以抵达的地方。',
      '你害怕的，是黑暗本身，还是黑暗里没有回应？',
      '沉默陪了你这么久，它是否也已经学会了你的声音？',
      '一个人走得太久，会不会把回声误认成陪伴？',
      '没人听见的那一刻，后来是不是一直留在你身边？',
      '安静并不空白，它藏着所有没有被允许说出的声音。',
      '也许你不是害怕独自留下，而是害怕无人记得你来过。',
      '黑暗没有靠近，是你终于看见了它一直在的位置。',
    ],
  },
  {
    pattern: /家|回家|故乡|妈妈|母亲|爸爸|父亲|房间|门口/,
    echoes: [
      '你想回去的那个家，还停留在同一个时间里吗？',
      '有些门一直记得你，只是门后的人已经改变。',
      '故乡最遥远的地方，也许不是路，而是无法复原的从前。',
      '你怀念的是那间房间，还是在那里被等待的自己？',
      '回家有时不是抵达一个地方，而是重新被一个声音认出。',
      '父母记住的你，和现在的你，还住在同一个名字里吗？',
      '有些灯为晚归的人亮着，也为再也不会回来的人亮着。',
      '门口没有变，可你每次回来都比上一次更远。',
    ],
  },
  {
    pattern: /海|河|湖|岸|潮汐|浪/,
    echoes: [
      '海没有替谁保存归期，却记得每一次靠近岸边的犹豫。',
      '你听见的是潮声，还是某句被反复带回来的话？',
      '有些记忆像海，看似退去，只是换了一个夜晚回来。',
      '岸一直在那里，可你想等待的船是否真的出发过？',
      '海把远方连在一起，也让每一次告别显得更远。',
      '浪一次次抹去痕迹，为什么你仍记得它原来的形状？',
      '你望向水面的那一刻，是在寻找远方，还是寻找倒影？',
      '潮汐知道如何返回，人却常常不知道该回到哪里。',
    ],
  },
  {
    pattern: /雨|雪|风/,
    echoes: [
      '雨替世界说了很多话，为什么你只记住其中一句？',
      '风带走声音，却总把某些熟悉的气味送回来。',
      '雪覆盖了路径，却没有抹去你知道它通往哪里的感觉。',
      '雨停以后，留在心里的声音为什么还没有停？',
      '风经过同一个地方很多次，却从不带回完全相同的消息。',
      '雪让世界变得安静，也让那些没有脚印的离开更明显。',
      '天气早已改变，你仍在等哪一场雨结束？',
      '有些风只吹过一次，却让一扇门响了很多年。',
    ],
  },
  {
    pattern: /月亮|月光|夜|星星|灯|窗/,
    echoes: [
      '那盏灯照亮的，也许不是路，而是你没有离开的部分。',
      '窗外的夜已经变了，窗内等待的人呢？',
      '月光每次都很相似，被它照见的人却已经不同。',
      '你抬头寻找星星时，是否也希望某个人正在看同一片黑暗？',
      '夜晚放大了这句话，也藏起了你不愿承认的答案。',
      '灯一直亮着，是因为有人等待，还是因为没人回来关掉它？',
      '窗把两个世界隔开，也让里面的人一直看得见远方。',
      '星光抵达你时已经走了很久，这句话也是吗？',
    ],
  },
  {
    pattern: /梦|醒来|睡着|清醒/,
    echoes: [
      '梦没有欺骗你，它只是拒绝按照现实的顺序说话。',
      '醒来以后仍记得的部分，也许才是梦真正想留下的。',
      '你走进梦里寻找答案，梦却把问题变成了风景。',
      '清醒让事物拥有名字，梦让名字重新变得陌生。',
      '如果梦中的你没有醒来，他会替你走向哪里？',
      '有些梦不是为了逃离现实，而是为了靠近无法直视的部分。',
      '睡着以后出现的那个人，知道自己已经离开了吗？',
      '梦境没有结束，只是在你睁眼后换了一种隐藏方式。',
    ],
  },
];

let echoHistoryCache = { entries: [] };
let echoRandomSequence = 0;

// 规范化输入，使只有空白差异的句子共享同一份回声历史。
function normalizeEchoSentence(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

// 为输入生成不包含原文的本地历史键，避免把私人句子写入存储。
function getEchoSentenceKey(value) {
  const normalized = normalizeEchoSentence(value);
  const reversed = Array.from(normalized).reverse().join('');
  return fnv1a(normalized).toString(36) + '-' + fnv1a(reversed).toString(36) + '-' + normalized.length;
}

// 收集去重后的语义候选与通用候选，供选择阶段分级使用。
function collectEchoCandidates(value) {
  const normalized = normalizeEchoSentence(value);
  const semanticCandidates = [];

  for (const category of ECHO_CATEGORIES) {
    if (category.pattern.test(normalized)) {
      semanticCandidates.push(...category.echoes);
    }
  }

  return {
    semantic: Array.from(new Set(semanticCandidates)),
    general: GENERAL_ECHOES.slice(),
  };
}

// 读取并校验本地回声历史；存储不可用时自动退回内存历史。
function loadEchoHistory() {
  try {
    const raw = window.localStorage.getItem(ECHO_HISTORY_KEY);
    if (!raw) return echoHistoryCache;

    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.entries)) return echoHistoryCache;

    echoHistoryCache = {
      entries: parsed.entries.filter((entry) => entry && typeof entry.key === 'string' && Array.isArray(entry.used)),
    };
  } catch (err) {
    console.warn('[SOMNIA] 回声历史读取失败，已切换到内存防重复。', err);
  }

  return echoHistoryCache;
}

// 保存有限数量的哈希记录，防止 localStorage 随使用时间无限增长。
function saveEchoHistory(history) {
  echoHistoryCache = history;
  try {
    window.localStorage.setItem(ECHO_HISTORY_KEY, JSON.stringify(history));
  } catch (err) {
    console.warn('[SOMNIA] 回声历史保存失败，本次仍使用内存防重复。', err);
  }
}

// 使用浏览器安全随机数选择候选；不可用时退回混合时间与序号的本地随机值。
function getEchoRandomIndex(length, seed) {
  if (length <= 1) return 0;

  try {
    const values = new Uint32Array(1);
    window.crypto.getRandomValues(values);
    return values[0] % length;
  } catch (err) {
    echoRandomSequence += 1;
    return fnv1a(seed + '|' + Date.now() + '|' + echoRandomSequence) % length;
  }
}

// 记录本次回声并按最近使用时间淘汰过旧的句子历史。
function recordEchoUse(history, key, usedIds, selectedId) {
  const nextUsedIds = usedIds.concat(selectedId).slice(-MAX_ECHO_HISTORY_PER_SENTENCE);
  const remainingEntries = history.entries.filter((entry) => entry.key !== key);
  remainingEntries.unshift({ key, used: nextUsedIds, updatedAt: Date.now() });
  history.entries = remainingEntries.slice(0, MAX_ECHO_HISTORY_SENTENCES);
  saveEchoHistory(history);
}

// 从语义候选中选择近期未出现的回声，候选耗尽后也避免立即重复上一条。
function buildEcho(value, hash) {
  const normalized = normalizeEchoSentence(value);
  const key = getEchoSentenceKey(normalized);
  const candidateGroups = collectEchoCandidates(normalized);
  const semanticCandidates = candidateGroups.semantic.map((text) => ({
    id: fnv1a(text).toString(36), text,
  }));
  const generalCandidates = candidateGroups.general.map((text) => ({
    id: fnv1a(text).toString(36), text,
  }));
  const candidates = semanticCandidates.concat(generalCandidates);
  const history = loadEchoHistory();
  const entry = history.entries.find((item) => item.key === key);
  let usedIds = entry ? entry.used.filter((id) => typeof id === 'string') : [];
  const usedSet = new Set(usedIds);
  let available = candidates.filter((candidate) => !usedSet.has(candidate.id));

  if (!available.length) {
    const mostRecentId = usedIds.length ? usedIds[usedIds.length - 1] : '';
    usedIds = mostRecentId ? [mostRecentId] : [];
    available = candidates.filter((candidate) => candidate.id !== mostRecentId);
  }

  const semanticIds = new Set(semanticCandidates.map((candidate) => candidate.id));
  const semanticAvailable = available.filter((candidate) => semanticIds.has(candidate.id));
  const selectionPool = semanticAvailable.length ? semanticAvailable : available;
  const selected = selectionPool[getEchoRandomIndex(selectionPool.length, normalized + '|' + hash)];
  recordEchoUse(history, key, usedIds, selected.id);
  return selected.text;
}

/* ---------------- Three.js 运行时 ---------------- */

let THREE = null;
let renderer = null;
let scene = null;
let camera = null;
let webglOK = false;

let starPoints = null;      // 背景星尘（整体跟随摄像机并缓慢旋转）
let fogPoints = null;       // 中景雾状粒子（逐粒子更新）
let fogBase = null;         // 雾粒子基准位置
let fogPhase = null;        // 漂浮相位
let fogAmp = null;          // 漂浮幅度
let fogPosAttr = null;
let glowSprite = null;      // 中央柔和光晕
let textGroup = null;       // 文字碎片组
let textSprites = [];       // { sprite, baseX, baseY, baseZ, phase, spin, size }

let cfg = null;             // 当前梦境配置
let sentence = '';

const FOG_DEPTH = 120;      // 雾场纵深（循环包裹）
const TEXT_DEPTH = 95;      // 文字场纵深（循环回收）
const MAX_TEXT_SPRITES = 60;

// 交互状态（全部预分配，动画循环内零新建对象）
const look = { x: 0, y: 0, tx: 0, ty: 0 };
const ripple = { active: false, t0: 0, ox: 0, oy: 0, oz: 0 };
const echoProtection = { value: 0, target: 0 };
const tmp = { v3: null, dir: null };
let speedMul = 1;
let traveled = 0;
let elapsed = 0;
let lastTime = 0;
let rafId = 0;
let running = false;
let dreamStartAt = 0;

// 计时器
let hintTimer = 0;
let echoTimer = 0;
let loadingTimer = 0;
let echoCloseTimer = 0;

/* ---------------- 初始化 ---------------- */

async function boot() {
  try {
    THREE = await import(THREE_CDN);
  } catch (err) {
    console.error('[SOMNIA] Three.js 加载失败：', err);
    showError('梦境机器的核心未能加载（可能是网络问题）。');
    return;
  }

  tmp.v3 = new THREE.Vector3();
  tmp.dir = new THREE.Vector3();

  try {
    initThree();
  } catch (err) {
    console.error('[SOMNIA] WebGL 初始化失败：', err);
    enterFallback();
    return;
  }

  webglOK = true;
  running = true;
  lastTime = performance.now();
  rafId = requestAnimationFrame(tick);
}

function initThree() {
  if (!window.WebGLRenderingContext) throw new Error('WebGLRenderingContext 不存在');

  const isMobile = matchMedia('(pointer: coarse)').matches;
  const dprCap = isMobile ? 1.25 : 1.75;

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x04060c, 1);
  dom.canvasWrap.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 400);
  camera.position.set(0, 0, 0);
  camera.rotation.order = 'YXZ';

  buildFields(null);

  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);
}

/* 柔和圆点纹理：让粒子像雾而不是方块（全局缓存一份） */
let softDotTex = null;
function getSoftDotTexture() {
  if (softDotTex) return softDotTex;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  softDotTex = new THREE.CanvasTexture(canvas);
  return softDotTex;
}

/* 依据配置（重建/重着色）粒子场与光晕 */
function buildFields(config) {
  // 清理旧对象
  if (starPoints) {
    scene.remove(starPoints);
    starPoints.geometry.dispose();
    starPoints.material.dispose();
    starPoints = null;
  }
  if (fogPoints) {
    scene.remove(fogPoints);
    fogPoints.geometry.dispose();
    fogPoints.material.dispose();
    fogPoints = null;
  }
  if (glowSprite) {
    scene.remove(glowSprite);
    if (glowSprite.material.map) glowSprite.material.map.dispose();
    glowSprite.material.dispose();
    glowSprite = null;
  }
  clearTextSprites();

  const c = config || {
    primaryHue: 222, secondaryHue: 265, warmth: 0.18, darkness: 0,
    fogDensity: 0.016, starCount: 1500, fogCount: 560, spread: 15,
  };

  const rand = mulberry32(c.hash || 1234567);
  const primary = new THREE.Color().setHSL(c.primaryHue / 360, 0.5, 0.72);
  const secondary = new THREE.Color().setHSL(c.secondaryHue / 360, 0.45, 0.62);

  scene.fog = new THREE.FogExp2(0x04060c, c.fogDensity);

  // --- 背景星尘：球壳分布，整体随摄像机移动 ---
  {
    const n = c.starCount;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = 70 + rand() * 90;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      pos[i * 3 + 2] = r * Math.cos(phi);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: primary, size: 0.55, sizeAttenuation: true,
      map: getSoftDotTexture(), alphaTest: 0.01,
      transparent: true, opacity: 0.75 - c.darkness * 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    starPoints = new THREE.Points(geo, mat);
    scene.add(starPoints);
  }

  // --- 中景雾粒子：纵深场，逐帧漂移 ---
  {
    const n = c.fogCount;
    fogBase = new Float32Array(n * 3);
    fogPhase = new Float32Array(n);
    fogAmp = new Float32Array(n);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      fogBase[i * 3] = (rand() - 0.5) * 60;
      fogBase[i * 3 + 1] = (rand() - 0.5) * 32;
      fogBase[i * 3 + 2] = -rand() * FOG_DEPTH;
      fogPhase[i] = rand() * Math.PI * 2;
      fogAmp[i] = 0.5 + rand() * 1.6;
      pos[i * 3] = fogBase[i * 3];
      pos[i * 3 + 1] = fogBase[i * 3 + 1];
      pos[i * 3 + 2] = fogBase[i * 3 + 2];
    }
    const geo = new THREE.BufferGeometry();
    fogPosAttr = new THREE.BufferAttribute(pos, 3);
    geo.setAttribute('position', fogPosAttr);
    const mat = new THREE.PointsMaterial({
      color: secondary, size: 1.1, sizeAttenuation: true,
      map: getSoftDotTexture(), alphaTest: 0.01,
      transparent: true, opacity: 0.3 - c.darkness * 0.1,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    fogPoints = new THREE.Points(geo, mat);
    scene.add(fogPoints);
  }

  // --- 中央柔和光晕（Canvas 径向渐变，琥珀色记忆光） ---
  {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    const warmR = 232, warmG = 176, warmB = 106;
    g.addColorStop(0, `rgba(${warmR},${warmG},${warmB},${0.5 + c.warmth * 0.4})`);
    g.addColorStop(0.35, `rgba(${warmR},${warmG},${warmB},${0.16 + c.warmth * 0.2})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0.85 - c.darkness * 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    glowSprite = new THREE.Sprite(mat);
    glowSprite.scale.setScalar(46);
    glowSprite.position.set(0, 2, -70);
    scene.add(glowSprite);
  }

  textGroup = new THREE.Group();
  scene.add(textGroup);
}

/* ---------------- 文字碎片 ---------------- */

function makeCharTexture(ch, hue, lightness) {
  try {
    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, size, size);
    ctx.font = `300 ${size * 0.52}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // 微光晕
    ctx.shadowColor = `hsla(${hue}, 70%, 75%, 0.9)`;
    ctx.shadowBlur = size * 0.12;
    ctx.fillStyle = `hsla(${hue}, 55%, ${lightness}%, 0.96)`;
    ctx.fillText(ch, size / 2, size / 2 + size * 0.02);
    return new THREE.CanvasTexture(canvas);
  } catch (err) {
    console.warn('[SOMNIA] 字符纹理创建失败，已跳过：', ch, err);
    return null;
  }
}

function spawnTextSprites(text) {
  clearTextSprites();
  const chars = Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_TEXT_SPRITES);
  if (!chars.length) return;

  const rand = mulberry32(cfg.hash ^ 0x9e3779b9);
  const spread = cfg.spread;

  chars.forEach((ch, i) => {
    const lightness = 78 + rand() * 14;
    const tex = makeCharTexture(ch, cfg.primaryHue, lightness);
    if (!tex) return; // 单个字符失败不影响其他

    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0.9,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const s = 1.5 + rand() * 1.4;
    sprite.scale.set(s, s, 1);

    const dist = cfg.textDistance;
    const rec = {
      sprite,
      baseX: (rand() - 0.5) * spread * 2 * dist,
      baseY: (rand() - 0.5) * spread * 1.1 * dist,
      baseZ: -(8 + (i / chars.length) * TEXT_DEPTH * 0.7 + rand() * TEXT_DEPTH * 0.3),
      phase: rand() * Math.PI * 2,
      spin: (rand() - 0.5) * 0.35,
      size: s,
    };
    sprite.position.set(rec.baseX, rec.baseY, rec.baseZ);
    textGroup.add(sprite);
    textSprites.push(rec);
  });
}

function clearTextSprites() {
  if (!textGroup) { textSprites = []; return; }
  for (const rec of textSprites) {
    textGroup.remove(rec.sprite);
    if (rec.sprite.material.map) rec.sprite.material.map.dispose();
    rec.sprite.material.dispose();
  }
  textSprites = [];
}

// 计算文字在回声中央阅读区域内需要被弱化的程度。
function getEchoProtectionStrength(px, py, pz) {
  tmp.v3.set(px, py, pz).project(camera);

  const isNarrow = window.innerWidth <= 600;
  const radiusX = isNarrow ? 0.94 : 0.72;
  const radiusY = isNarrow ? 0.52 : 0.62;
  const centerY = isNarrow ? 0.02 : 0.1;
  const nx = tmp.v3.x / radiusX;
  const ny = (tmp.v3.y - centerY) / radiusY;
  const distance = Math.sqrt(nx * nx + ny * ny);

  if (distance <= 0.72) return 1;
  if (distance >= 1.12) return 0;

  const edge = (distance - 0.72) / 0.4;
  const smoothEdge = edge * edge * (3 - 2 * edge);
  return 1 - smoothEdge;
}

/* ---------------- 交互 ---------------- */

function onPointerMove(e) {
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = (e.clientY / window.innerHeight) * 2 - 1;
  look.tx = nx;
  look.ty = ny;
}

// 触摸拖动 / 点击区分
let touchStart = null;

function onPointerDown(e) {
  if (state !== State.DREAM && state !== State.ECHO) return;
  if (e.target !== renderer?.domElement) return;
  touchStart = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
}

function onPointerMoveDrag(e) {
  if (!touchStart || e.pointerType === 'mouse') return;
  const dx = e.clientX - touchStart.x;
  const dy = e.clientY - touchStart.y;
  if (Math.abs(dx) + Math.abs(dy) > 10) touchStart.moved = true;
  if (touchStart.moved) {
    look.tx = Math.max(-1, Math.min(1, dx / (window.innerWidth * 0.3)));
    look.ty = Math.max(-1, Math.min(1, dy / (window.innerHeight * 0.3)));
  }
}

function onPointerUp(e) {
  if (!touchStart) return;
  const wasTap = !touchStart.moved && (performance.now() - touchStart.t) < 350;
  touchStart = null;
  if (wasTap && (state === State.DREAM || state === State.ECHO) && e.target === renderer?.domElement) {
    fireRipple(e.clientX, e.clientY);
  }
  if (e.pointerType !== 'mouse') {
    // 触摸松开后观察方向缓慢回中
    look.tx *= 0.5;
    look.ty *= 0.5;
  }
}

function fireRipple(clientX, clientY) {
  if (!webglOK || !camera) return;
  const ndcX = (clientX / window.innerWidth) * 2 - 1;
  const ndcY = -(clientY / window.innerHeight) * 2 + 1;
  tmp.v3.set(ndcX, ndcY, 0.5).unproject(camera);
  tmp.dir.copy(tmp.v3).sub(camera.position).normalize();
  ripple.ox = camera.position.x + tmp.dir.x * 20;
  ripple.oy = camera.position.y + tmp.dir.y * 20;
  ripple.oz = camera.position.z + tmp.dir.z * 20;
  ripple.t0 = elapsed;
  ripple.active = true;
}

function onWheel(e) {
  if (state !== State.DREAM && state !== State.ECHO) return;
  speedMul = Math.max(0.35, Math.min(2.6, speedMul - Math.sign(e.deltaY) * 0.12));
}

function onResize() {
  if (!renderer || !camera) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function onVisibility() {
  if (document.hidden) {
    running = false;
    cancelAnimationFrame(rafId);
  } else if (webglOK && (state === State.DREAM || state === State.ECHO || state === State.INTRO || state === State.LOADING)) {
    running = true;
    lastTime = performance.now();
    rafId = requestAnimationFrame(tick);
  }
}

/* ---------------- 动画循环 ---------------- */

function tick(now) {
  if (!running) return;
  rafId = requestAnimationFrame(tick);

  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (dt > 0.05) dt = 0.05; // 页面恢复或卡顿时避免跳变
  elapsed += dt;

  // 回声开关只改变目标值，动画循环负责平滑进入和退出保护状态。
  echoProtection.value += (echoProtection.target - echoProtection.value) * Math.min(1, dt * 3.8);

  const inDream = state === State.DREAM || state === State.ECHO;

  // 摄像机前进（输入页也极缓慢漂移，让首页不是静态）
  const speed = inDream && cfg ? cfg.camSpeed * speedMul : 0.25;
  camera.position.z -= speed * dt;
  if (inDream) traveled += speed * dt;

  // 视差观察方向（缓动逼近）
  look.x += (look.tx - look.x) * Math.min(1, dt * 3.2);
  look.y += (look.ty - look.y) * Math.min(1, dt * 3.2);
  camera.rotation.y = -look.x * 0.22;
  camera.rotation.x = -look.y * 0.13;

  // 星尘：跟随摄像机并缓慢旋转（梦关键词时旋转加快）
  if (starPoints) {
    starPoints.position.z = camera.position.z;
    starPoints.rotation.y = elapsed * (cfg && cfg.swirl ? 0.02 : 0.006);
    starPoints.rotation.z = elapsed * 0.002;
  }

  // 光晕：保持在远方并轻微呼吸
  if (glowSprite) {
    glowSprite.position.z = camera.position.z - 70;
    glowSprite.position.x = camera.position.x * 0.4;
    glowSprite.position.y = 2 + Math.sin(elapsed * 0.4) * 1.2;
    const pulse = 46 + Math.sin(elapsed * 0.6) * 3.5;
    glowSprite.scale.setScalar(pulse);
  }

  // 扩散波参数
  let ripR = 0, ripAmp = 0;
  if (ripple.active) {
    const age = elapsed - ripple.t0;
    if (age > 2.6) {
      ripple.active = false;
    } else {
      ripR = age * 26;
      ripAmp = Math.exp(-age * 1.4) * 3.2;
    }
  }

  // 雾粒子：漂移 + 包裹 + 关键词行为 + 扩散波
  if (fogPoints && fogPosAttr) {
    const arr = fogPosAttr.array;
    const n = fogPhase.length;
    const camZ = camera.position.z;
    const t = elapsed;
    const fall = cfg && cfg.fall ? 2.2 : 0;
    const wave = cfg && cfg.wave ? 1 : 0;

    for (let i = 0; i < n; i++) {
      const ix = i * 3, iy = ix + 1, iz = ix + 2;
      const ph = fogPhase[i], amp = fogAmp[i];

      let px = fogBase[ix] + Math.sin(t * 0.1 + ph) * amp;
      let py = fogBase[iy] + Math.cos(t * 0.13 + ph * 1.3) * amp * 0.6;
      let pz = fogBase[iz] + Math.sin(t * 0.07 + ph * 1.7) * amp * 0.8;

      if (fall) {
        py -= (t * fall + ph * 3) % 32;
        py = ((py + 16) % 32 + 32) % 32 - 16;
      }
      if (wave) {
        px += Math.sin(t * 0.5 + pz * 0.12) * 1.4;
        py += Math.sin(t * 0.35 + pz * 0.08) * 0.5;
      }

      // 纵深包裹：始终处于摄像机前方
      let dz = (camZ - 12 - pz) % FOG_DEPTH;
      if (dz < 0) dz += FOG_DEPTH;
      pz = camZ - 12 - dz;

      // 点击扩散波
      if (ripple.active) {
        const dx = px - ripple.ox, dy = py - ripple.oy, dzz = pz - ripple.oz;
        const d = Math.sqrt(dx * dx + dy * dy + dzz * dzz) + 0.0001;
        const band = Math.exp(-((d - ripR) * (d - ripR)) / 20) * ripAmp;
        if (band > 0.01) {
          px += (dx / d) * band;
          py += (dy / d) * band;
          pz += (dzz / d) * band;
        }
      }

      arr[ix] = px; arr[iy] = py; arr[iz] = pz;
    }
    fogPosAttr.needsUpdate = true;
  }

  // 文字碎片：漂浮 + 自转 + 回收 + 扩散波
  if (textSprites.length) {
    const camZ = camera.position.z;
    const t = elapsed;
    for (const rec of textSprites) {
      const sp = rec.sprite;
      let px = rec.baseX + Math.sin(t * 0.3 + rec.phase) * 0.7;
      let py = rec.baseY + Math.cos(t * 0.24 + rec.phase * 1.4) * 0.55;
      let pz = rec.baseZ;

      if (cfg && cfg.swirl) {
        const ang = t * 0.08 + rec.phase;
        px += Math.cos(ang) * 0.9;
        py += Math.sin(ang) * 0.9;
      }

      // 回收：被摄像机越过后送回深处
      let rel = (camZ - 6 - pz) % TEXT_DEPTH;
      if (rel < 0) rel += TEXT_DEPTH;
      pz = camZ - 6 - rel;

      if (ripple.active) {
        const dx = px - ripple.ox, dy = py - ripple.oy, dzz = pz - ripple.oz;
        const d = Math.sqrt(dx * dx + dy * dy + dzz * dzz) + 0.0001;
        const band = Math.exp(-((d - ripR) * (d - ripR)) / 22) * ripAmp * 1.4;
        if (band > 0.01) {
          px += (dx / d) * band;
          py += (dy / d) * band;
          pz += (dzz / d) * band;
        }
      }

      sp.position.set(px, py, pz);
      const protectionStrength = getEchoProtectionStrength(px, py, pz);
      sp.material.opacity = 0.9 * (1 - echoProtection.value * protectionStrength * 0.95);
      sp.material.rotation = Math.sin(t * 0.2 + rec.phase) * 0.4 + t * rec.spin * 0.1;
    }
  }

  // 梦境深度显示
  if (inDream && dom.depthValue) {
    const pct = 99.9 * (1 - Math.exp(-traveled / 130));
    dom.depthValue.textContent = pct.toFixed(1) + '%';
  }

  renderer.render(scene, camera);
}

/* ---------------- 降级与错误 ---------------- */

function enterFallback() {
  webglOK = false;
  document.body.classList.add('fallback');
  dom.fallbackNotice.classList.remove('hidden');
  if (dom.canvasWrap) dom.canvasWrap.style.display = 'none';
}

function showError(msg) {
  dom.errorMessage.textContent = msg;
  dom.errorBox.classList.remove('hidden');
}

/* ---------------- 状态切换 ---------------- */

function setLayer(el, show) {
  el.classList.toggle('hidden', !show);
}

function clearTimers() {
  clearTimeout(hintTimer);
  clearTimeout(echoTimer);
  clearTimeout(loadingTimer);
  clearTimeout(echoCloseTimer);
  hintTimer = echoTimer = loadingTimer = echoCloseTimer = 0;
}

function enterDream() {
  const text = dom.input.value.trim();
  if (!text) {
    dom.inputError.textContent = '请先写下一句话。';
    dom.input.classList.remove('shake');
    void dom.input.offsetWidth; // 重启动画
    dom.input.classList.add('shake');
    dom.input.focus();
    return;
  }
  dom.inputError.textContent = '';
  sentence = text.slice(0, 60);

  state = State.LOADING;
  setLayer(dom.intro, false);
  dom.loadingText.textContent = '正在拆开这句话……';
  setLayer(dom.loading, true);

  cfg = buildDreamConfig(sentence);

  if (webglOK) {
    buildFields(cfg);
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
    spawnTextSprites(sentence);
  }

  traveled = 0;
  speedMul = 1;
  ripple.active = false;
  echoProtection.value = 0;
  echoProtection.target = 0;
  dom.sessionId.textContent = 'DREAM SESSION ' + cfg.session;

  loadingTimer = setTimeout(() => {
    setLayer(dom.loading, false);
    state = State.DREAM;
    dreamStartAt = performance.now();
    dom.hints.classList.remove('faded');
    setLayer(dom.hud, true);

    hintTimer = setTimeout(() => dom.hints.classList.add('faded'), 10000);
    echoTimer = setTimeout(showEcho, 15000);
  }, 1400);
}

function showEcho() {
  if (state !== State.DREAM) return;
  state = State.ECHO;
  clearTimeout(echoTimer);
  clearTimeout(echoCloseTimer);
  echoProtection.target = 1;

  // 1) 先清空上一次回声内容，再用 textContent 一次性填入（杜绝重复拼接）
  dom.echoText.textContent = '';
  dom.echoOrigin.textContent = '';
  // 2) 原句最多 60 字，超出以省略号收尾；只显示一次
  const shown = sentence.length > 60 ? sentence.slice(0, 60) + '…' : sentence;
  dom.echoText.textContent = '“' + buildEcho(sentence, cfg.hash) + '”';
  dom.echoOrigin.textContent = '“' + shown + '”';

  // 3) 重启入场动画：先复位再强制 reflow，最后加 .open
  dom.echoPanel.classList.remove('hidden', 'open', 'closing');
  void dom.echoPanel.offsetWidth;
  dom.echoPanel.classList.add('open');

  setLayer(dom.listenBtn, false);
  // 4) 焦点移到回声区域（键盘用户立即可达按钮）
  dom.echoPanel.focus({ preventScroll: true });
}

function continueDrift() {
  if (state !== State.ECHO) return;
  state = State.DREAM;
  echoProtection.target = 0;

  // 450ms 淡出完成后再隐藏 DOM，保证关闭动画可见
  dom.echoPanel.classList.remove('open');
  dom.echoPanel.classList.add('closing');
  clearTimeout(echoCloseTimer);
  echoCloseTimer = setTimeout(() => {
    dom.echoPanel.classList.add('hidden');
    dom.echoPanel.classList.remove('closing');
  }, 480);

  setLayer(dom.listenBtn, true);
  // 焦点恢复到合理位置
  dom.listenBtn.focus({ preventScroll: true });
}

function resetToIntro() {
  clearTimers();
  state = State.INTRO;

  if (webglOK) {
    clearTextSprites();
    ripple.active = false;
    // 保留星尘/雾场，重置为默认色调，让首页保持氛围
    buildFields(null);
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
  }

  look.x = look.y = look.tx = look.ty = 0;
  traveled = 0;
  speedMul = 1;
  echoProtection.value = 0;
  echoProtection.target = 0;
  cfg = null;
  sentence = '';

  setLayer(dom.echoPanel, false);
  dom.echoPanel.classList.remove('open', 'closing');
  dom.echoText.textContent = '';
  dom.echoOrigin.textContent = '';
  setLayer(dom.hud, false);
  setLayer(dom.loading, false);
  setLayer(dom.listenBtn, true);
  setLayer(dom.intro, true);
  dom.input.value = '';
  dom.input.focus({ preventScroll: true });
}

/* ---------------- 事件绑定 ---------------- */

dom.form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state === State.INTRO) enterDream();
});

dom.backBtn.addEventListener('click', resetToIntro);
dom.restartBtn.addEventListener('click', resetToIntro);
dom.driftBtn.addEventListener('click', continueDrift);
dom.listenBtn.addEventListener('click', showEcho);

// Esc 关闭回声并继续漂流（全局只绑定一次）
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state === State.ECHO) continueDrift();
});

dom.retryBtn.addEventListener('click', () => {
  dom.errorBox.classList.add('hidden');
  boot();
});

window.addEventListener('pointermove', onPointerMove, { passive: true });
window.addEventListener('pointermove', onPointerMoveDrag, { passive: true });
window.addEventListener('pointerdown', onPointerDown, { passive: true });
window.addEventListener('pointerup', onPointerUp, { passive: true });
window.addEventListener('wheel', onWheel, { passive: true });

boot();
