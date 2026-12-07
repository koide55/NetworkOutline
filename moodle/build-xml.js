#!/usr/bin/env node
// スライドの「演習」ページの問題を、Moodle にインポートできる問題 XML にする。
//
//   node moodle/build-xml.js                 演習 + ポートフォリオ
//   node moodle/build-xml.js --no-portfolio  演習だけ
//
//   → moodle/xml/第01回_インターネットとアプリケーション層.xml … 第08回（回ごと）
//   → moodle/xml/全8回.xml                                        （まとめて1本）
//
// 設問の文面は slides/decks/lecNN.js の exercises から読む（単一ソース）。
// 文面を直すときは decks の側だけを直し、これを実行し直す。
// 問題名・解答欄の書き出し・採点の目安は moodle/exercises.js にある。
//
// 演習はどれも記述式なので、すべて作文問題（essay）にする。各回の小テストは
//   演習4問 × 2点 ＋ ポートフォリオ 2点 ＝ 10点
// になる。Moodle の小テストの最大評点（既定 10）と一致するので、換算は要らない。
const fs = require('fs');
const path = require('path');
const meta = require('./exercises');

const ROOT = path.join(__dirname, '..');
const COURSE = '通信工学通論';
const POINTS = 2;                       // 1問の配点
const withPortfolio = !process.argv.includes('--no-portfolio');

// ---------------------------------------------------------------- decks を読む
function readDecks() {
  const dir = path.join(ROOT, 'slides', 'decks');
  return fs.readdirSync(dir)
    .filter((f) => /^lec\d\d\.js$/.test(f))
    .sort()
    .map((f) => require(path.join(dir, f)))
    .filter((d) => d.exercises && d.exercises.length);
}

// ---------------------------------------------------------------- HTML
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const para = (s) => `<p>${esc(s).replace(/\n/g, '<br>')}</p>`;
const list = (xs) => `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

function questionText(id, text, m) {
  return [para(text), m.hint ? `<p><em>${esc(m.hint)}</em></p>` : ''].join('\n');
}

function graderInfo(m) {
  const out = [
    `<p><strong>採点の目安</strong>（${POINTS}点）　${POINTS}点：要点をすべて押さえている。1点：要点の一部。` +
      '0点：未回答、または問いに答えていない。「あるとよい点」が書けていれば、要点が1つ欠けていても満点にしてよい。</p>',
    '<p><strong>要点</strong></p>', list(m.must),
  ];
  if (m.plus && m.plus.length) out.push('<p><strong>あるとよい点</strong></p>', list(m.plus));
  if (m.note) out.push(`<p><em>${esc(m.note)}</em></p>`);
  if (m.example) out.push('<p><strong>解答例</strong></p>', `<pre>${esc(m.example.join('\n'))}</pre>`);
  return out.join('\n');
}

// 解答欄にあらかじめ入れておく書き出し。editor は HTML、monospaced は素の文字
function template(m) {
  if (!m.template) return '';
  if (m.format === 'monospaced') return m.template.join('\n');
  return m.template.map((l) => `<p>${esc(l)}</p>`).join('');
}

// ---------------------------------------------------------------- XML
const cdata = (s) => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
const el = (tag, body, format = 'html') => `<${tag} format="${format}"><text>${body ? cdata(body) : ''}</text></${tag}>`;

function categoryXml(cat) {
  return `  <question type="category">
    <category><text>$course$/top/${esc(cat)}</text></category>
    <info format="html"><text></text></info>
  </question>`;
}

function essayXml({ name, text, grader, tmpl, format = 'editor', files = 0 }) {
  return `  <question type="essay">
    <name><text>${esc(name)}</text></name>
    ${el('questiontext', text)}
    ${el('generalfeedback')}
    <defaultgrade>${POINTS.toFixed(7)}</defaultgrade>
    <penalty>0.0000000</penalty>
    <hidden>0</hidden>
    <responseformat>${format}</responseformat>
    <responserequired>1</responserequired>
    <responsefieldlines>${format === 'monospaced' ? 20 : 12}</responsefieldlines>
    <minwordlimit></minwordlimit>
    <maxwordlimit></maxwordlimit>
    <attachments>${files}</attachments>
    <attachmentsrequired>0</attachmentsrequired>
    <maxbytes>0</maxbytes>
    <filetypeslist></filetypeslist>
    ${el('graderinfo', grader)}
    ${el('responsetemplate', tmpl, format === 'monospaced' ? 'plain_text' : 'html')}
  </question>`;
}

// ポートフォリオ（第1回のガイダンスで示した2点、200文字以上）
function portfolioXml(d) {
  const text = [
    `<p><strong>今回の問い</strong>　${esc(d.question)}</p>`,
    '<p>次の2点を書く。あわせて200文字以上。</p>',
    '<ol><li>今回の問いに、自分の言葉で答える。講義の言い回しをなぞるのではなく、自分の言葉に置き換えて書く。</li>',
    '<li>分からなかったこと。「分からなかった」と書いて減点することはない。どこで詰まったかを書く。</li></ol>',
  ].join('\n');
  const grader = [
    `<p><strong>採点の目安</strong>（${POINTS}点）　2点が揃って200文字以上なら${POINTS}点。片方だけ、または短すぎるときは1点。` +
      '「分からなかったこと」の中身で減点しない。</p>',
    '<p>「分からなかったこと」は次の回の冒頭で取り上げる材料にする。</p>',
  ].join('\n');
  return essayXml({
    name: `第${d.no}回 ポートフォリオ`,
    text, grader,
    tmpl: '<p>1. 今回の問いへの答え：</p><p></p><p>2. 分からなかったこと：</p>',
  });
}

// ---------------------------------------------------------------- 組み立て
const seen = new Set();
const errors = [];

function buildLecture(d) {
  const nn = String(d.no).padStart(2, '0');
  const cat = `${COURSE}/第${nn}回 ${d.title}`;
  const out = [categoryXml(cat)];
  for (const [id, text] of d.exercises) {
    const m = meta[id];
    seen.add(id);
    if (!m) { errors.push(`${id}: moodle/exercises.js に無い`); continue; }
    if (!m.name || !m.must || !m.must.length) { errors.push(`${id}: name か must が無い`); continue; }
    out.push(essayXml({
      name: `${id} ${m.name}`,
      text: questionText(id, text, m),
      grader: graderInfo(m),
      tmpl: template(m),
      format: m.format,
      files: m.files || 0,
    }));
  }
  if (withPortfolio) out.push(portfolioXml(d));
  return { cat, xml: out, n: out.length - 1 };
}

const wrap = (body) => ['<?xml version="1.0" encoding="UTF-8"?>',
  `<!-- ${COURSE}（アプリケーション層編）演習`,
  '     moodle/build-xml.js が slides/decks/lecNN.js から生成。手で直さないこと -->',
  '<quiz>', ...body, '</quiz>', ''].join('\n');

const decks = readDecks();
for (const id of Object.keys(meta)) if (!decks.some((d) => d.exercises.some(([e]) => e === id))) {
  errors.push(`${id}: moodle/exercises.js にあるが、どの decks の exercises にも無い`);
}

const results = decks.map(buildLecture);
if (errors.length) {
  console.error('作れなかった:\n  ' + errors.join('\n  '));
  process.exit(1);
}

const dir = path.join(ROOT, 'moodle', 'xml');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

let total = 0;
decks.forEach((d, i) => {
  const { xml, n } = results[i];
  const file = `第${String(d.no).padStart(2, '0')}回_${d.title}.xml`;
  fs.writeFileSync(path.join(dir, file), wrap(xml));
  total += n;
  console.log(`第${d.no}回  ${n}問  ${n * POINTS}点  ${file}`);
});
const allName = `全${decks.length}回.xml`;
fs.writeFileSync(path.join(dir, allName), wrap(results.flatMap((r) => r.xml)));

console.log(`\n${allName}  ${total}問（演習 ${seen.size}問${withPortfolio ? ` ＋ ポートフォリオ ${decks.length}問` : ''}）`);
console.log(`すべて作文問題。1問 ${POINTS}点`);
if (!withPortfolio) {
  console.log('ポートフォリオを入れていないので、各回の素点は8点。最大評点10に自動で換算される');
}
