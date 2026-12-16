import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const marker = html.match(/\/\* LOGIC_START \*\/([\s\S]*?)\/\* LOGIC_END \*\//);
if (!marker) throw new Error("logic markers missing");

const context = {};
vm.createContext(context);
vm.runInContext(marker[1] + `
this.api = {
  cleanItemLine, parseItemLines, looksLikeSentence, splitClauses, alignChars,
  isPunctChar, classifyOCR, answersMatch, stripPunct, slowRate, shouldUseSlots,
  usesSentenceUI, expectedLen, dictationParts, dictationPauseMs, dictationSpeech, readAgainStartPart,
  setPunct(on) { punctMatch = !!on; }
};
`, context);
const {
  cleanItemLine, parseItemLines, looksLikeSentence, splitClauses, alignChars,
  isPunctChar, classifyOCR, answersMatch, stripPunct, slowRate, shouldUseSlots,
  usesSentenceUI, expectedLen, dictationParts, dictationPauseMs, dictationSpeech, readAgainStartPart, setPunct
} = context.api;

const plain = (v) => JSON.parse(JSON.stringify(v));

test("built-in word audio is unchanged", () => {
  const line = html.split("\n").find(l => l.startsWith("const ITEMS"));
  assert.ok(line, "ITEMS line missing");
  const hash = crypto.createHash("sha256").update(line, "utf8").digest("hex");
  assert.equal(hash, "2a8b474b3ef5198f2db0d0b87fce39e35086e8a4a60fac3f7165c562114231cd");
  assert.equal(line.split("data:audio/mpeg;base64,").length - 1, 34);
  assert.equal(line.includes('"a": null'), false);
  const words = [...line.matchAll(/"w": "([^"]*)"/g)].map(m => m[1]);
  assert.equal(words.length, 34);
  assert.deepEqual(words.slice(0, 3), ["遮掩", "心扉", "分享"]);
  assert.equal(words.filter(w => w.length > 4).length, 0);
});

test("custom parser keeps punctuation and strips leading numbers", () => {
  assert.equal(html.includes("[^\\u4e00-\\u9fffA-Za-z0-9]"), false);
  assert.equal(cleanItemLine("1. 今天天氣很好。"), "今天天氣很好。");
  assert.equal(cleanItemLine("1、今天天氣很好，我們去公園。"), "今天天氣很好，我們去公園。");
  assert.equal(cleanItemLine("（1）分享"), "分享");
  assert.equal(cleanItemLine("  心扉  "), "心扉");
  assert.equal(cleanItemLine("「小朋友」說：「你好。」"), "「小朋友」說：「你好。」");
  assert.equal(cleanItemLine("你完成功課了嗎？"), "你完成功課了嗎？");
  const lines = parseItemLines([
    "1. 今天天氣很好，我們去公園。",
    "1. 今天天氣很好，我們去公園。",
    "",
    "2、遮掩",
    "Hello",
    "……"
  ].join("\n"));
  assert.deepEqual(plain(lines), ["今天天氣很好，我們去公園。", "遮掩"]);
});

test("sentence shape and slots", () => {
  assert.equal(looksLikeSentence("遮掩"), false);
  assert.equal(looksLikeSentence("黑漆漆"), false);
  assert.equal(looksLikeSentence("今天天氣很好。"), true);
  assert.equal(shouldUseSlots({ w: "遮掩", kind: "word" }), true);
  assert.equal(shouldUseSlots({ w: "今天天氣很好。", kind: "word" }), false);
  assert.equal(shouldUseSlots({ w: "好", kind: "sentence" }), false);
  assert.equal(usesSentenceUI({ w: "好", kind: "sentence" }), true);
});

test("clause split keeps punctuation on the clause", () => {
  assert.deepEqual(plain(splitClauses("今天天氣很好，我們去公園。")), ["今天天氣很好，", "我們去公園。"]);
  assert.deepEqual(plain(splitClauses("你好嗎？我很好！")), ["你好嗎？", "我很好！"]);
  assert.deepEqual(plain(splitClauses("你好！！")), ["你好！！"]);
  assert.deepEqual(plain(splitClauses("遮掩")), ["遮掩"]);
});

test("character diff marks the wrong character", () => {
  const ops = alignChars("今天天氣很壞。", "今天天氣很好。");
  const bad = ops.filter(op => op.t !== "eq");
  assert.equal(bad.length, 1);
  assert.deepEqual(plain(bad[0]), { t: "sub", g: "壞", a: "好" });
  const missing = alignChars("今天天氣很好我們去公園。", "今天天氣很好，我們去公園。");
  assert.ok(missing.some(op => op.t === "del" && op.a === "，"));
  const rebuilt = alignChars("abc", "axc");
  assert.equal(rebuilt.map(op => op.g || "").join(""), "abc");
  assert.equal(rebuilt.map(op => op.a || "").join(""), "axc");
});

test("punctuation setting", () => {
  const item = { w: "今天天氣很好。", kind: "sentence" };
  setPunct(true);
  assert.equal(answersMatch("今天天氣很好", "今天天氣很好。", item), false);
  assert.equal(answersMatch("今天天氣很好。", "今天天氣很好。", item), true);
  setPunct(false);
  assert.equal(answersMatch("今天天氣很好", "今天天氣很好。", item), true);
  assert.equal(answersMatch("今天 天氣 很好", "今天天氣很好。", item), true);
  assert.equal(answersMatch("今天天氣很壞", "今天天氣很好。", item), false);
  assert.equal(stripPunct("「你好。」"), "你好");
  assert.equal(isPunctChar("，"), true);
  assert.equal(isPunctChar("好"), false);
  assert.equal(isPunctChar("々"), false);
  assert.equal(expectedLen(item), 6);
  setPunct(true);
  assert.equal(expectedLen(item), 7);
});

test("words still require an exact match", () => {
  setPunct(false);
  assert.equal(answersMatch("遮掩", "遮掩", { w: "遮掩", kind: "word" }), true);
  assert.equal(answersMatch("遮掩。", "遮掩", { w: "遮掩", kind: "word" }), false);
});

test("OCR keeps sentence punctuation and splits short words", () => {
  const mixed = classifyOCR("遮掩\n心扉\n今天天氣很好，我們去公園。\n");
  assert.deepEqual(plain(mixed.words), ["遮掩", "心扉"]);
  assert.deepEqual(plain(mixed.sents), ["今天天氣很好，我們去公園。"]);

  const listed = classifyOCR("1、遮掩、心扉、分享");
  assert.deepEqual(plain(listed.words), ["遮掩", "心扉", "分享"]);
  assert.deepEqual(plain(listed.sents), []);

  const two = classifyOCR("今天天氣很好。我們去公園。");
  assert.deepEqual(plain(two.sents), ["今天天氣很好。", "我們去公園。"]);
  assert.deepEqual(plain(two.words), []);

  const spaced = classifyOCR("遮掩 心扉 分享");
  assert.deepEqual(plain(spaced.words), ["遮掩", "心扉", "分享"]);

  const numberedSentence = classifyOCR("3. 你完成功課了嗎？");
  assert.deepEqual(plain(numberedSentence.sents), ["你完成功課了嗎？"]);
});

test("slow replay is slower than the chosen rate", () => {
  assert.equal(slowRate(1), 0.75);
  assert.equal(slowRate(0.7), 0.6);
  assert.ok(slowRate(1) < 1);
});

const DEC16_WORDS = [
  "時尚", "高聳", "莊嚴", "獨特", "氣派", "威武", "目不暇接", "興致勃勃", "煩囂",
  "簡潔", "典雅", "寧靜", "喧鬧", "古舊", "精美", "門庭若市", "截然不同", "不知不覺"
];
const DEC16_PARAGRAPH = "這個日夜煩囂的廣場，佈滿熙來攘往的遊人。我們踏在用黑、白碎石砌成波浪紋圖案地上，彷彿置身海上，隨着人潮向前湧去，感到很有趣。狹長的廣場中央有一座噴泉，站在這裏，我們彷彿到了從前的歐洲，周圍有多座被列為世界文化遺產的歐陸式建築物。";

function jsonLine(prefix) {
  const line = html.split("\n").find(l => l.startsWith(prefix));
  assert.ok(line, prefix + " missing");
  return line;
}

function quotedWords(line) {
  return [...line.matchAll(/"w": "([^"]*)"/g)].map(m => m[1]);
}

test("16 December words are a separate Mandarin scope", () => {
  assert.match(html, /data-scope="1">第一次</);
  assert.match(html, /data-scope="2">第二次</);
  assert.match(html, /data-scope="16">12月16日</);
  const line = jsonLine("const DEC16_WORDS");
  assert.deepEqual(quotedWords(line), DEC16_WORDS);
  assert.deepEqual([...line.matchAll(/"set": (\d+)/g)].map(m => Number(m[1])), Array(18).fill(16));
  assert.equal(line.split("data:audio/mpeg;base64,").length - 1, 18);
  assert.equal(line.includes('"a": null'), false);
  const head = Buffer.from(line.match(/base64,([A-Za-z0-9+/=]+)/)[1].slice(0, 8), "base64");
  assert.equal(head[0], 0xff);
  assert.equal(head[1], 0xf3);
  assert.match(html, /return ITEMS\.concat\(DEC16_WORDS\)/);
});

test("official sentence is only the supplied 16 December paragraph", () => {
  const line = jsonLine("const SENTENCES");
  const words = quotedWords(line);
  assert.equal(words[0], DEC16_PARAGRAPH);
  assert.equal(words.slice(1).join(""), DEC16_PARAGRAPH);
  assert.ok(words.slice(1).some(part => part.includes("黑、白")));
  assert.deepEqual([...line.matchAll(/"set": (\d+)/g)].map(m => Number(m[1])), [16]);
  assert.equal(line.split("data:audio/mpeg;base64,").length - 1, words.length);
  assert.equal(line.includes('"a": null'), false);
  const head = Buffer.from(line.match(/base64,([A-Za-z0-9+/=]+)/)[1].slice(0, 8), "base64");
  assert.equal(head[0], 0xff);
  assert.equal(head[1], 0xf3);
  assert.equal(html.includes("未有官方句子"), true);
  assert.equal(html.includes("官方句子未加入"), true);
  assert.equal(html.includes("const SENTENCES = [];"), false);
  assert.equal(html.includes("未能分句"), false);
});

test("sentence dictation pauses after each clause", () => {
  const parts = plain(dictationParts(DEC16_PARAGRAPH));
  assert.equal(parts.join(""), DEC16_PARAGRAPH);
  assert.ok(parts.length >= 8);
  assert.ok(parts.some(part => part.includes("黑、白")));
  assert.ok(parts.every(part => !part.endsWith("、")));
  assert.equal(dictationPauseMs("站在這裏，"), 2500);
  assert.equal(dictationPauseMs("這個日夜煩囂的廣場，"), 4950);
  assert.equal(dictationPauseMs("佈滿熙來攘往的遊人。"), 7200);
  assert.ok(dictationPauseMs("佈滿熙來攘往的遊人。") > dictationPauseMs("這個日夜煩囂的廣場，"));
  assert.match(html, /id="passage"/);
  assert.match(html, /完整課文/);
  assert.match(html, /停一停，等小朋友寫呢一段/);
});

test("passage reading speaks punctuation names and keeps the written marks", () => {
  assert.equal(dictationSpeech("這個日夜煩囂的廣場，"), "這個日夜煩囂的廣場，逗號");
  assert.equal(dictationSpeech("佈滿熙來攘往的遊人。"), "佈滿熙來攘往的遊人。句號");
  assert.equal(
    dictationSpeech("我們踏在用黑、白碎石砌成波浪紋圖案地上，"),
    "我們踏在用黑、頓號白碎石砌成波浪紋圖案地上，逗號"
  );
  assert.equal(dictationSpeech("站在這裏，"), "站在這裏，逗號");
  assert.equal(dictationSpeech("你完成功課了嗎？"), "你完成功課了嗎？問號");
  assert.equal(dictationSpeech("真好看！"), "真好看！感嘆號");
  assert.equal(dictationSpeech("注意；下一句：開始。"), "注意；分號下一句：冒號開始。句號");
  assert.equal(dictationSpeech("「小朋友」說：『你好。』"), "「前引號小朋友」後引號說：冒號『前單引號你好。句號』後單引號");
  assert.equal(dictationSpeech("他說：“你好。”"), "他說：冒號“前引號你好。句號”後引號");
  assert.equal(dictationSpeech("（澳門）"), "（前括號澳門）後括號");
  assert.equal(dictationSpeech("《桂林山水》"), "《前書名號桂林山水》後書名號");
  assert.equal(dictationSpeech("想了很久……才說。"), "想了很久……省略號才說。句號");
  assert.equal(dictationSpeech("原因——天氣。"), "原因——破折號天氣。句號");
  const spoken = dictationParts(DEC16_PARAGRAPH).map(dictationSpeech);
  assert.equal(spoken.join("").split("頓號").length - 1, 1);
  assert.equal(spoken.join("").split("逗號").length - 1, 7);
  assert.equal(spoken.join("").split("句號").length - 1, 3);
  assert.equal(DEC16_PARAGRAPH.includes("彷彿"), true);
  assert.equal(DEC16_PARAGRAPH.includes("這裏"), true);
  assert.equal(DEC16_PARAGRAPH.includes("從彿"), false);
  assert.equal(DEC16_PARAGRAPH.includes("這裡"), false);
  assert.match(html, /playMandarinText\(dictationSpeech\(part\.w\)/);
  assert.match(html, /return playMandarinText\(item\.w, rate\)/);
});

test("practice can pause and resume without skipping ahead", () => {
  assert.match(html, /id="pauseBtn"/);
  assert.equal(html.includes("id=\"pauseDock\""), false);
  assert.equal(html.includes("id=\"playDock\""), false);
  assert.match(html, /function toggleReadPause/);
  assert.match(html, /已暫停。寫完可以撳「繼續」。/);
  assert.match(html, /id="pauseBtn"[^>]*>暫停</);
  assert.match(html, /\$\("pauseBtn"\)\.onclick = \(\) => toggleReadPause\(\)/);
});

test("read again restarts the whole passage from the first clause", () => {
  assert.equal(readAgainStartPart(), 0);
  assert.equal(readAgainStartPart(9), 0);
  assert.match(html, /\$\("play"\)\.onclick = \(\) => playCurrent\(\)/);
  assert.match(html, /playSentenceDictation\(item, token, times, rate, readAgainStartPart\(\)\)/);
  assert.equal(html.includes("replayPart"), false);
  assert.equal(html.includes("activePartIndex"), false);
  assert.match(html, /讀完。可以再讀，或者去下一題。/);
  assert.equal((html.match(/id="play"/g) || []).length, 1);
});

test("next clause is separate from pause and read again", () => {
  assert.match(html, /id="nextClause"[^>]*>下一段</);
  assert.match(html, /\$\("nextClause"\)\.onclick = \(\) => nextClause\(\)/);
  assert.match(html, /function nextClause\(/);
  assert.match(html, /playSentenceDictation\(item, token, repeatCount, playbackRate, next\)/);
  assert.notEqual(
    html.match(/\$\("nextClause"\)\.onclick = \(\) => ([^;]+);/)[1],
    "playCurrent()"
  );
  assert.notEqual(
    html.match(/\$\("pauseBtn"\)\.onclick = \(\) => ([^;]+);/)[1],
    "playCurrent()"
  );
});

test("speed applies to the clip that is already playing", () => {
  assert.match(html, /function applyPlaybackRate\(rate\)/);
  assert.match(html, /audio\.playbackRate = r/);
  assert.match(html, /applyPlaybackRate\(playbackRate\)/);
  assert.match(html, /audio\.onplaying = \(\) => applyPlaybackRate\(playbackRate\)/);
  assert.match(html, /id="rateSegP"/);
});
