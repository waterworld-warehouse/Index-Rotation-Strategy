#!/usr/bin/env node
/**
 * 创业板 × 红利低波 轮动看板 —— 静态构建脚本
 *
 * 做三件事：
 *   1. 抓创业板指 399006 与中证红利低波 H30269 的日线（多数据源兜底）
 *   2. 合并进仓库里的 data.json（历史底座保留，只追加新交易日）
 *   3. 把数据内联进模板，输出 _site/index.html（纯静态，可直接托管）
 *
 * 运行：node build.mjs
 * 依赖：Node 18+（用原生 fetch），无第三方包
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(ROOT, "data.json");
const TEMPLATE_FILE = path.join(ROOT, "template.html");
const OUT_DIR = path.join(ROOT, "_site");

const TH_LOW = 0.19;
const TH_HIGH = 0.34;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

/* ---------------- 时间（一律按北京时间） ---------------- */
function bjParts() {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const o = {};
  for (const p of f.formatToParts(new Date())) o[p.type] = p.value;
  return o;
}
const bjDate = () => { const o = bjParts(); return `${o.year}-${o.month}-${o.day}`; };
const bjStamp = () => { const o = bjParts(); return `${o.year}-${o.month}-${o.day} ${o.hour}:${o.minute}`; };

/* ---------------- 网络 ---------------- */
async function getText(url, referer, timeout = 25000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      headers: {
        "User-Agent": UA,
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Referer: referer || "https://www.csindex.com.cn/",
      },
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// 新浪的接口返回的是 {day:"..."} 这种未加引号的 key，不是严格 JSON
function parseLoose(txt) {
  const s = String(txt).trim().replace(/^[^\[{]*/, "").replace(/[)\s;]+$/, "");
  try { return JSON.parse(s); } catch (_) { /* 继续尝试修复 */ }
  const fixed = s.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":');
  return JSON.parse(fixed);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withRetry(label, fn, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      const v = await fn();
      if (v && v.length) return v;
      lastErr = new Error("返回空数据");
    } catch (e) {
      lastErr = e;
    }
    console.log(`  · ${label} 第 ${i} 次失败：${lastErr.message}${i < attempts ? "，15 秒后重试" : ""}`);
    if (i < attempts) await sleep(15000);
  }
  throw lastErr;
}

/* ---------------- 创业板指 399006 ---------------- */
async function cybFromSina() {
  const url =
    "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData" +
    "?symbol=sz399006&scale=240&ma=no&datalen=1023";
  const js = parseLoose(await getText(url, "https://finance.sina.com.cn"));
  return (js || [])
    .map((r) => [String(r.day).slice(0, 10), Math.round(parseFloat(r.close) * 100) / 100])
    .filter(([d, c]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(c));
}

async function cybFromTencent() {
  const chunks = [
    ["2013-01-01", "2017-12-31"],
    ["2018-01-01", "2022-12-31"],
    ["2023-01-01", bjDate()],
  ];
  const out = [];
  for (const [s, e] of chunks) {
    const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sz399006,day,${s},${e},1400,qfq`;
    const js = parseLoose(await getText(url, "https://gu.qq.com/"));
    const node = js && js.data && js.data.sz399006;
    if (!node) continue;
    for (const r of node.qfqday || node.day || []) {
      const c = Math.round(parseFloat(r[2]) * 100) / 100;
      if (/^\d{4}-\d{2}-\d{2}$/.test(r[0]) && isFinite(c)) out.push([r[0], c]);
    }
  }
  return out;
}

async function cybFromEastmoney() {
  const url =
    "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=0.399006" +
    "&fields1=f1,f2,f3&fields2=f51,f53&klt=101&fqt=1&beg=20130101&end=20500101&lmt=5000";
  const js = parseLoose(await getText(url, "https://quote.eastmoney.com/"));
  const k = (js && js.data && js.data.klines) || [];
  return k
    .map((r) => {
      const p = String(r).split(",");
      return [p[0], Math.round(parseFloat(p[1]) * 100) / 100];
    })
    .filter(([d, c]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(c));
}

async function fetchCyb() {
  const sources = [
    ["新浪财经", cybFromSina],
    ["腾讯行情", cybFromTencent],
    ["东方财富", cybFromEastmoney],
  ];
  for (const [name, fn] of sources) {
    try {
      console.log(`创业板指 ← ${name}`);
      const rows = await withRetry(name, fn, name === "新浪财经" ? 3 : 2);
      if (rows.length > 200) return { rows, source: name };
      throw new Error("数据条数过少：" + rows.length);
    } catch (e) {
      console.log(`  × ${name} 放弃：${e.message}`);
    }
  }
  throw new Error("创业板指全部数据源失败");
}

/* ---------------- 红利低波 H30269 ---------------- */
async function hlFromCsindex() {
  const end = new Date(Date.now() + 10 * 864e5);
  const p = (n) => String(n).padStart(2, "0");
  const endStr = `${end.getFullYear()}${p(end.getMonth() + 1)}${p(end.getDate())}`;
  const url =
    `https://www.csindex.com.cn/csindex-home/perf/index-perf` +
    `?indexCode=H30269&startDate=20130101&endDate=${endStr}`;
  const js = parseLoose(await getText(url, "https://www.csindex.com.cn/"));
  const rows = (js && js.data) || [];
  const today = bjDate();
  const out = [];
  for (const r of rows) {
    const td = String(r.tradeDate || "");
    if (td.length !== 8 || !r.close) continue;
    const ds = `${td.slice(0, 4)}-${td.slice(4, 6)}-${td.slice(6)}`;
    if (ds > today) continue;
    out.push([ds, Math.round(parseFloat(r.close) * 100) / 100]);
  }
  return out;
}

async function hlFromEastmoney() {
  const url =
    "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=2.H30269" +
    "&fields1=f1,f2,f3&fields2=f51,f53&klt=101&fqt=1&beg=20130101&end=20500101&lmt=5000";
  const js = parseLoose(await getText(url, "https://quote.eastmoney.com/"));
  const k = (js && js.data && js.data.klines) || [];
  return k
    .map((r) => {
      const p = String(r).split(",");
      return [p[0], Math.round(parseFloat(p[1]) * 100) / 100];
    })
    .filter(([d, c]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(c));
}

async function fetchHl() {
  const sources = [
    ["中证指数官网", hlFromCsindex],
    ["东方财富", hlFromEastmoney],
  ];
  for (const [name, fn] of sources) {
    try {
      console.log(`红利低波 ← ${name}`);
      const rows = await withRetry(name, fn, 3);
      if (rows.length > 200) return { rows, source: name };
      throw new Error("数据条数过少：" + rows.length);
    } catch (e) {
      console.log(`  × ${name} 放弃：${e.message}`);
    }
  }
  throw new Error("红利低波全部数据源失败");
}

/* ---------------- 合并 ---------------- */
function mergeSeries(oldS, rows) {
  const m = new Map();
  if (oldS && oldS.d) for (let i = 0; i < oldS.d.length; i++) m.set(oldS.d[i], oldS.c[i]);
  let added = 0;
  for (const [d, c] of rows) {
    if (!m.has(d)) added++;
    m.set(d, c);
  }
  const d = [...m.keys()].sort();
  return { s: { d, c: d.map((k) => m.get(k)) }, added };
}

/* ---------------- 渲染 ---------------- */
function renderHtml(cyb, hl) {
  const tpl = fs.readFileSync(TEMPLATE_FILE, "utf8");
  const latest = [cyb.d.at(-1) || "—", hl.d.at(-1) || "—"].sort()[0];
  return tpl
    .replace("__CYB__", () => JSON.stringify(cyb))
    .replace("__HL__", () => JSON.stringify(hl))
    .replace(/__BUILD_AT__/g, () => bjStamp())
    .replace(/__LATEST__/g, () => latest);
}

/* ---------------- 主流程 ---------------- */
async function main() {
  console.log("=== 轮动看板静态构建 " + bjStamp() + " ===");

  let base = { cyb: { d: [], c: [] }, hl: { d: [], c: [] } };
  try {
    const j = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    if (j.cyb && j.hl) base = j;
    console.log(`底板数据：创业板 ${base.cyb.d.at(-1)} / 红利低波 ${base.hl.d.at(-1)}`);
  } catch (e) {
    console.log("未找到 data.json，首次构建从零开始");
  }

  const warnings = [];
  let cybRows = null, hlRows = null, cybSrc = "-", hlSrc = "-";

  try {
    const r = await fetchCyb();
    cybRows = r.rows; cybSrc = r.source;
  } catch (e) {
    warnings.push("创业板指抓取失败：" + e.message + "（沿用旧数据）");
  }

  try {
    const r = await fetchHl();
    hlRows = r.rows; hlSrc = r.source;
  } catch (e) {
    warnings.push("红利低波抓取失败：" + e.message + "（沿用旧数据）");
  }

  const cybM = mergeSeries(base.cyb, cybRows || []);
  const hlM = mergeSeries(base.hl, hlRows || []);
  const cyb = cybM.s, hl = hlM.s;

  if (!cyb.d.length || !hl.d.length) {
    console.error("× 没有任何可用数据，终止（保留线上旧页面）");
    process.exit(1);
  }

  // 落盘数据底板：只在行情真正变化时才写，避免每天仅因时间戳不同就产生一个提交
  const payload = JSON.stringify({ cyb, hl });
  const prev = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, "utf8") : "";
  if (payload !== prev) {
    fs.writeFileSync(DATA_FILE, payload);
    console.log("data.json 已更新");
  } else {
    console.log("data.json 无变化（没有新的交易日），不产生提交");
  }

  // 输出静态站点
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "index.html"), renderHtml(cyb, hl));
  fs.writeFileSync(
    path.join(OUT_DIR, "data.json"),
    JSON.stringify({ cyb, hl, fetched_at: new Date().toISOString(), cyb_source: cybSrc, hl_source: hlSrc })
  );
  fs.writeFileSync(path.join(OUT_DIR, ".nojekyll"), "");

  // 文章子站：article/ 原样复制到 _site/article/，与服务根路径的看板共存
  const artDir = path.join(ROOT, "article");
  if (fs.existsSync(artDir)) {
    fs.cpSync(artDir, path.join(OUT_DIR, "article"), { recursive: true });
    console.log("已复制 article/ → _site/article/");
  }

  const x = cyb.c.at(-1) / hl.c.at(-1);
  console.log(`创业板指 ${cyb.c.at(-1)}（${cyb.d.at(-1)}，新增 ${cybM.added} 天）← ${cybSrc}`);
  console.log(`红利低波 ${hl.c.at(-1)}（${hl.d.at(-1)}，新增 ${hlM.added} 天）← ${hlSrc}`);
  console.log(`比值 x = ${x.toFixed(4)} ｜ 阈值 ${TH_LOW} ~ ${TH_HIGH} ｜ 信号 ` +
    (x < TH_LOW ? "全仓创业板 159915" : x > TH_HIGH ? "全仓红利低波 512890" : "维持原仓位"));

  if (cyb.d.at(-1) !== hl.d.at(-1)) {
    console.log(`注意：两个指数最新日期不一致（${cyb.d.at(-1)} vs ${hl.d.at(-1)}），中证官网偶尔延迟发布，属正常`);
  }

  for (const w of warnings) console.log("::warning::" + w);
  console.log("=== 构建完成 → _site/index.html ===");
}

main().catch((e) => {
  console.error("× 构建异常：" + (e && e.stack || e));
  process.exit(1);
});
