'use strict';
// Логика без интерфейса: страны, интервальные повторения, картины.
const CONTINENTS = [
  { id: 'europe',   name: 'Европа',        inName: 'Европе' },
  { id: 'asia',     name: 'Азия',          inName: 'Азии' },
  { id: 'africa',   name: 'Африка',        inName: 'Африке' },
  { id: 'namerica', name: 'Сев. Америка',  inName: 'Северной Америке' },
  { id: 'samerica', name: 'Юж. Америка',   inName: 'Южной Америке' },
  { id: 'oceania',  name: 'Океания',       inName: 'Океании' },
];
const COUNTRIES = [];
const BY_CODE = {};
function addCountries(continent, list) {
  for (const c of list) {
    c.continent = continent;
    COUNTRIES.push(c);
    BY_CODE[c.code] = c;
  }
}

const MODES = [
  { id: 'flags',    name: 'Флаги' },
  { id: 'capitals', name: 'Столицы' },
  { id: 'both',     name: 'Флаги + столицы' },
];

// Шаг 0 — это 10 минут, дальше дни. На карте: начал учить — штриховка, с шага 2 (3 дня) —
// бледный флаг, а после ответа без вариантов («Вспомни сам») с шага 3 (7 дней) — яркий.
// paint: 0 — ещё не был ярким, 1 — был, но потом ошибся, 2 — яркий.
const DAYS = [0, 1, 3, 7, 16, 35, 90];
const ALMOST_STEP = 2;
const LEARNED_STEP = 3;
const TEN_MIN = 10 * 60 * 1000;
const AGAIN = 0, HARD = 1, GOOD = 2;

// Учебный день начинается в 4 утра: вечернее занятие не сдвигает всё на сутки.
function dueInDays(now, days) {
  const d = new Date(now - 4 * 3600 * 1000);
  d.setHours(4, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

// recalled — ответ дан без вариантов
function schedule(card, grade, now, recalled) {
  // Первая проверка новой карточки: успех лишь ставит её в очередь на 10 минут.
  if (!card) return { step: 0, top: 0, lapses: 0, due: now + TEN_MIN, paint: 0, t: now, lt: 0 };
  let step = card.step;
  if (grade === AGAIN) step = 0;
  else if (grade === GOOD) step = Math.min(step + 1, DAYS.length - 1);
  let paint = card.paint || 0;
  if (grade === AGAIN) paint = paint ? 1 : 0;
  else if (grade === GOOD && recalled && card.step >= LEARNED_STEP) paint = 2;
  return {
    step,
    top: Math.max(card.top || 0, step),
    lapses: (card.lapses || 0) + (grade === AGAIN ? 1 : 0),
    due: step === 0 ? now + TEN_MIN : dueInDays(now, DAYS[step]),
    paint,
    t: now,
    lt: grade === AGAIN ? now : card.lt || 0,
  };
}

const isLearned = (card) => !!card && card.paint === 2;
const isAlmost = (card) => !!card && card.paint !== 2 && (card.step >= ALMOST_STEP || card.paint === 1);
// прогресс, сохранённый до появления вариантов: там все ответы были «вспомни сам»
const oldPaint = (c) => c.step >= LEARNED_STEP ? 2 : (c.top || 0) >= LEARNED_STEP ? 1 : 0;

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
const stepLabel = (step) => step === 0 ? 'через 10 мин' : `через ${DAYS[step]} ${plural(DAYS[step], 'день', 'дня', 'дней')}`;

// В картинах звуковые куски взяты в {скобки}.
const sceneFull = (text) => text.replace(/\{([^}]*)\}/g, '<b>$1</b>');
const sceneMasked = (text) => text.replace(/\{[^}]*\}/g, '<span class="mask">░░</span>');
