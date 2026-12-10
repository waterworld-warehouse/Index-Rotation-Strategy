# 创业板 × 红利低波 · 相对强弱轮动看板（GitHub Pages 静态版）

按规则 `x = 创业板指(399006) ÷ 中证红利低波(H30269)` 给出仓位信号：

| 条件 | 动作 | 标的 |
|---|---|---|
| `x < 0.19` | 全仓创业板 | 159915 |
| `x > 0.34` | 全仓红利低波 | 512890 |
| 0.19 ~ 0.34 | 维持原仓位 | — |

每天 **16:05（北京时间）** 由 GitHub Actions 自动抓收盘数据、重新生成页面、发布到 GitHub Pages。
不需要服务器，不需要你的电脑开机。

---

## 一、三步上线

### 1. 建仓库并上传文件

在 GitHub 新建一个 **Public** 仓库（免费版 Pages 只支持公开仓库），名字随意，比如 `rotation-dashboard`。

然后把这个目录里的所有文件推上去（注意 `.github` 是隐藏目录，别漏）：

```bash
cd ghpages
git init
git add .
git commit -m "init: 轮动看板"
git branch -M main
git remote add origin https://github.com/<你的用户名>/rotation-dashboard.git
git push -u origin main
```

> 用 GitHub Desktop 或网页版"上传文件"也行，但要确认 `.github/workflows/daily.yml` 上传成功——
> 没有它就不会自动更新。

### 2. 打开 Pages

仓库 → **Settings** → 左侧 **Pages** → **Build and deployment** → Source 选 **GitHub Actions**。

（不要选 "Deploy from a branch"，那样不会跑我们的构建流程。）

### 3. 手动跑一次

仓库 → **Actions** → 左侧 "每日更新轮动数据并发布" → 右侧 **Run workflow** → 绿色按钮。

大约 1 分钟跑完，页面地址是：

```
https://<你的用户名>.github.io/<仓库名>/
```

以后每个交易日 16:05 会自动更新，你什么都不用做。

---

## 二、本地预览 / 手动更新

```bash
node build.mjs          # 抓数 + 生成 _site/index.html
```

直接双击打开 `_site/index.html` 就能看。需要 Node 18 以上，无第三方依赖。

---

## 三、几个关键点

**时间**：GitHub 的定时器只认 UTC，`5 8 * * 1-5` = 北京时间 16:05，周一到周五。
免费版会被排队，实际通常晚 3~15 分钟——抓的是已收盘的定盘数据，晚一点不影响结果。

**60 天规则**：公开仓库若连续 60 天没有任何提交，定时任务会被 GitHub 自动停用。
本流程每个交易日都会提交 `data.json`，正常不会触发。

**数据源**（多路兜底，挂了自动换下一个）：

| 指数 | 主源 | 备源 |
|---|---|---|
| 创业板指 399006 | 新浪财经 | 腾讯行情、东方财富 |
| 红利低波 H30269 | 中证指数官网 | 东方财富 |

抓取失败时脚本会保留上一次的数据继续发布（页面不会白屏），并在 Actions 日志里打黄色警告。

**中证官网延迟**：H30269 偶尔比创业板指晚一天发布，属正常现象，页面会以两个指数的**共同最新交易日**为准。

---

## 四、目录说明

```
template.html                页面模板（数据用占位符 __CYB__ / __HL__ 注入）
data.json                    历史数据底板（每个交易日自动追加，别手动删）
build.mjs                    抓数 + 合并 + 渲染，一次性脚本
package.json                 npm run build
.github/workflows/daily.yml  定时任务（16:05 抓数 → 提交 → 发布 Pages）
_site/                       构建产物，已被 .gitignore 忽略
```

---

## 五、想换平台

`_site/` 就是纯静态文件（只有 `index.html` 和 `data.json`），可以直接扔到
Cloudflare Pages、Netlify、Vercel、对象存储等任何静态托管上，把
`.github/workflows/daily.yml` 里的发布步骤换成对应平台即可。

> 提示：`*.github.io` 在中国大陆访问速度一般，偶尔会抽风。如果主要在国内看，
> 可以考虑加一层 Cloudflare 自定义域名，或换用国内对象存储（需要域名备案）。

---

回测口径：T 日收盘信号作用于 T+1 日涨跌，不含交易费用与 ETF 跟踪误差。
本项目仅作规则演示，不构成投资建议。
