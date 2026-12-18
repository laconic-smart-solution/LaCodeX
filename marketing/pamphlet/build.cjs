// Builds the Laconic AI Workspace pamphlet (English and Simplified Chinese).
// Run with Electron so the pages render exactly as in Chrome:
//   desktop/node_modules/electron/dist/electron --no-sandbox --headless marketing/pamphlet/build.cjs
// Output: marketing/pamphlet/Laconic-AI-Workspace-Pamphlet-<EN|ZH>.pdf and a matching .html next to it.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const here = __dirname
const asset = (name) => `file://${path.join(here, 'assets', name)}`

app.on('window-all-closed', () => {})
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('no-sandbox')

// ── Copy ─────────────────────────────────────────────────────────────────────
// Every claim comes from the product feature list or from pricing/src/plans.ts.
const COPY = {
  en: {
    lang: 'en',
    file: 'Laconic-AI-Workspace-Pamphlet-EN.pdf',
    brand: 'Laconic AI Workspace',
    cover: {
      eyebrow: 'Laconic AI Workspace',
      before: 'Your coding workspace, with',
      accent: 'Claude',
      after: 'beside you.',
      lede: 'A personal workspace, an editor, a terminal and coding sessions with Claude. Every change waits for your approval.',
      coda: ['Workspace', 'Projects', 'Sessions', 'Usage'],
    },
    idea: {
      eyebrow: '01 · The idea',
      title: 'Claude does the work.<br>You keep the decision.',
      body: 'Claude can read your project files, change them, and run commands. Before it edits a file or runs a command, it asks. You approve it or you refuse it.',
      pillars: [
        ['Your own workspace', 'Each person has a workspace for their projects and coding sessions.'],
        ['Approval first', 'Approve or refuse a file change or a command before it runs.'],
        ['Usage you can see', 'Estimated cost and a history of sessions, for the period you choose.'],
      ],
      quote: 'Ask. Review. Approve.',
    },
    workspace: {
      eyebrow: '02 · Workspace',
      title: 'A workspace that is yours.',
      alt: 'The workspace home page',
      bullets: [
        'Projects and sessions in one personal workspace',
        'Start and stop the workspace',
        'Storage use and active sessions at a glance',
        'Recent projects and recent sessions',
        'A backup of the whole workspace',
      ],
    },
    projects: {
      eyebrow: '03 · Projects',
      title: 'Files, editor, git and terminal in one screen.',
      alt: 'A project open in the editor',
      bullets: [
        'Browse, create, rename and delete files and folders',
        'Search files, and open several in tabs with unsaved edits kept',
        'Git: see changes, stage, commit, branch, push and open a pull request',
        'Start a local repository, or link and clone one from GitHub',
        'A terminal inside the project',
      ],
    },
    sessions: {
      eyebrow: '04 · Coding sessions',
      title: 'Ask Claude. Approve what it does.',
      alt: 'A coding session with the chat open',
      bullets: [
        'Choose Claude Haiku 5.5, Sonnet 5.5 or Opus 5.5, as the account allows',
        'Ask before edits and commands, accept edits inside the project, or plan without changing anything',
        'Attach files or photos to a question',
        'Interrupt a reply, or stop the session',
      ],
    },
    usage: {
      eyebrow: '05 · Usage and control',
      title: 'Know what it costs. Know who did what.',
      alt: 'The usage page',
      forYou: 'For every user',
      forAdmins: 'For administrators',
      you: ['Your own usage for a chosen period', 'Estimated cost and a history of sessions'],
      admins: ['Users, departments, roles and Claude keys', 'Usage for the whole organisation', 'An audit log'],
    },
    plans: {
      eyebrow: '06 · Plans',
      title: 'Choose how you work.',
      unit: 'USD · for 30 days',
      items: [
        {
          level: 'Level 1', name: 'Personal', price: 40,
          detail: 'One person, in their own workspace.',
          points: ['Claude Haiku 5.5 and Sonnet 5.5', 'Projects, editor, terminal and git', 'Up to 3 coding sessions at a time', '2 GB of storage'],
        },
        {
          level: 'Level 2', name: 'Studio', price: 70, mark: 'Most popular',
          detail: 'Daily work on this computer.',
          points: ['Everything in Personal', 'Claude Opus 5.5', 'Coding on this computer', 'MCP servers you add', 'Your own API key'],
        },
        {
          level: 'Level 3', name: 'Office', price: 100, mark: 'Best value',
          detail: 'A group, with administration.',
          points: ['Everything in Studio', 'Users and departments', 'Every workspace, with backups', 'Usage for the organisation', 'An audit log'],
        },
      ],
      enterprise: 'Enterprise: a tailored quotation for your organisation.',
      cta: 'Register for workspace access. An administrator approves Claude access.',
      note: 'Amounts are quotation figures. This is not a tax invoice.',
    },
  },
  zh: {
    lang: 'zh-CN',
    file: 'Laconic-AI-Workspace-Pamphlet-ZH.pdf',
    brand: 'Laconic AI Workspace',
    cover: {
      eyebrow: 'Laconic AI Workspace',
      before: '你的编码工作区，',
      accent: 'Claude',
      after: '就在身旁。',
      lede: '个人工作区、编辑器、终端，以及与 Claude 的编码会话。每一次更改，都等待你的批准。',
      coda: ['工作区', '项目', '会话', '用量'],
    },
    idea: {
      eyebrow: '01 · 理念',
      title: 'Claude 负责执行，<br>决定权在你手中。',
      body: 'Claude 可以读取并修改你的项目文件，也可以运行命令。在编辑文件或运行命令之前，它会先询问。你可以批准，也可以拒绝。',
      pillars: [
        ['属于你的工作区', '每个人都有自己的工作区，存放项目和编码会话。'],
        ['先批准，后执行', '在文件更改或命令运行之前，批准或拒绝。'],
        ['用量一目了然', '在你选择的时间段内，查看预估费用和会话历史。'],
      ],
      quote: '提问。审阅。批准。',
    },
    workspace: {
      eyebrow: '02 · 工作区',
      title: '一个真正属于你的工作区。',
      alt: '工作区首页',
      bullets: [
        '项目和会话集中在个人工作区',
        '启动和停止工作区',
        '存储用量和活动会话一目了然',
        '最近的项目和最近的会话',
        '整个工作区的备份',
      ],
    },
    projects: {
      eyebrow: '03 · 项目',
      title: '文件、编辑器、Git 和终端，一屏俱全。',
      alt: '在编辑器中打开的项目',
      bullets: [
        '浏览、创建、重命名和删除文件与文件夹',
        '搜索文件，以标签页打开多个文件并保留未保存的修改',
        'Git：查看更改、暂存、提交、创建分支、推送并发起拉取请求',
        '初始化本地仓库，或关联并克隆 GitHub 仓库',
        '项目内的终端',
      ],
    },
    sessions: {
      eyebrow: '04 · 编码会话',
      title: '向 Claude 提问，由你批准它的操作。',
      alt: '已打开聊天的编码会话',
      bullets: [
        '选择 Claude Haiku 5.5、Sonnet 5.5 或 Opus 5.5（以账号权限为准）',
        '编辑和命令前询问、在项目内自动接受编辑，或只做规划而不更改任何内容',
        '提问时可附加文件或照片',
        '中断当前回复，或停止会话',
      ],
    },
    usage: {
      eyebrow: '05 · 用量与管控',
      title: '花了多少，谁做了什么，清清楚楚。',
      alt: '用量页面',
      forYou: '面向每位用户',
      forAdmins: '面向管理员',
      you: ['你自己在所选时间段内的用量', '预估费用和会话历史'],
      admins: ['用户、部门、角色和 Claude 密钥', '整个组织的用量', '审计日志'],
    },
    plans: {
      eyebrow: '06 · 方案',
      title: '选择适合你的工作方式。',
      unit: '美元 · 30 天',
      items: [
        {
          level: '第 1 级', name: '个人版', price: 40,
          detail: '一个人，在自己的工作区中使用。',
          points: ['Claude Haiku 5.5 和 Sonnet 5.5', '项目、编辑器、终端和 Git', '同时最多 3 个编码会话', '2 GB 存储'],
        },
        {
          level: '第 2 级', name: '工作室版', price: 70, mark: '最受欢迎',
          detail: '在这台电脑上日常工作。',
          points: ['包含个人版的全部功能', 'Claude Opus 5.5', '在本机上编码', '自行添加的 MCP 服务器', '专属 API 密钥'],
        },
        {
          level: '第 3 级', name: '办公版', price: 100, mark: '超值之选',
          detail: '面向团队，含管理功能。',
          points: ['包含工作室版的全部功能', '用户和部门', '所有工作区，含备份', '整个组织的用量', '审计日志'],
        },
      ],
      enterprise: '企业版：为你的组织量身定制报价。',
      cta: '注册以获得工作区访问权限，Claude 的使用权限由管理员批准。',
      note: '金额为报价数字，并非税务发票。',
    },
  },
}

// ── Styles ───────────────────────────────────────────────────────────────────
const css = (zh) => `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,600;1,300;1,400&family=Jost:wght@200;300;400&display=swap');
:root{
  --ink:#0B0B12; --ink-2:#12121C;
  --violet:#8B7CFF; --violet-light:#CFC8FF;
  --gold:#D9B877; --gold-light:#EBD9A8;
  --cream:#F2EFFA; --warm-white:#FAF8FF; --body:#DAD6EA;
  --display:${zh ? "'Noto Serif CJK SC','Cormorant Garamond',serif" : "'Cormorant Garamond','Noto Serif CJK SC',serif"};
  --sans:${zh ? "'Noto Sans CJK SC','Jost',sans-serif" : "'Jost','Noto Sans CJK SC',sans-serif"};
}
@page{size:1080px 1080px;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--ink)}
body{font-family:var(--sans);color:var(--body);-webkit-font-smoothing:antialiased}
.page{width:1080px;height:1080px;position:relative;overflow:hidden;background:var(--ink);break-after:page}
.page:last-child{break-after:auto}
.bg{position:absolute;inset:0}
.bg.a{background:
  radial-gradient(900px 620px at 12% 0%, rgba(139,124,255,.34), transparent 70%),
  radial-gradient(800px 600px at 100% 100%, rgba(40,190,160,.20), transparent 70%),
  linear-gradient(180deg,#0B0B12 0%,#0E0E18 100%)}
.bg.b{background:
  radial-gradient(800px 560px at 100% 0%, rgba(139,124,255,.28), transparent 70%),
  radial-gradient(700px 520px at 0% 100%, rgba(217,184,119,.12), transparent 70%),
  linear-gradient(180deg,#0B0B12 0%,#0D0D17 100%)}
.grid{position:absolute;inset:0;opacity:.5;background-image:
  linear-gradient(rgba(207,200,255,.045) 1px,transparent 1px),
  linear-gradient(90deg,rgba(207,200,255,.045) 1px,transparent 1px);
  background-size:54px 54px;
  -webkit-mask-image:radial-gradient(ellipse at 50% 40%,#000 25%,transparent 75%);mask-image:radial-gradient(ellipse at 50% 40%,#000 25%,transparent 75%)}
.inner{position:absolute;inset:0;padding:68px 84px 60px;display:flex;flex-direction:column}
.eyebrow{font-family:var(--sans);font-weight:300;font-size:${zh ? '1.05rem' : '0.95rem'};letter-spacing:${zh ? '6px' : '7px'};text-transform:uppercase;color:var(--gold-light)}
.rule{height:1px;background:linear-gradient(to right,transparent,var(--gold),transparent);margin-top:20px}
.rule.left{background:linear-gradient(to right,var(--gold),transparent)}
h1,h2{font-family:var(--display);color:var(--warm-white);margin:0;font-weight:${zh ? 400 : 300};letter-spacing:${zh ? '1px' : '0'}}
h2{font-size:${zh ? '3.1rem' : '3.7rem'};line-height:1.12;margin-top:30px}
.lede,.body{font-weight:300;line-height:${zh ? 1.8 : 1.55};color:var(--body)}
.spacer{flex:1}
.coda{display:flex;justify-content:center;align-items:center;gap:26px;font-size:${zh ? '1.1rem' : '1rem'};letter-spacing:${zh ? '5px' : '6px'};text-transform:uppercase;color:var(--gold-light);font-weight:300}
.coda i{font-style:normal;color:var(--gold)}
/* cover */
.cover h1{font-size:${zh ? '6.2rem' : '7.2rem'};line-height:1.02}
.cover h1 em{font-style:italic;color:var(--violet-light);font-weight:${zh ? 400 : 300}}
.cover .lede{font-size:1.65rem;max-width:760px;margin-top:40px}
.mark{display:flex;align-items:center;gap:16px}
.mark span.logo{width:44px;height:44px;border-radius:12px;background:var(--violet);display:inline-flex;align-items:center;justify-content:center;color:#fff;font-family:'DejaVu Sans Mono',monospace;font-size:1.25rem}
/* idea */
.idea h2{font-size:${zh ? '4.6rem' : '5.6rem'};line-height:1.06;margin-top:36px}
.idea .body{font-size:1.75rem;max-width:860px;margin-top:44px}
.pillars{display:grid;grid-template-columns:repeat(3,1fr);gap:0;margin-top:80px}
.pillar{padding:0 30px;border-left:1px solid rgba(217,184,119,.45)}
.pillar:first-child{padding-left:0;border-left:0}
.pillar h3{font-family:var(--display);font-weight:${zh ? 400 : 400};font-size:${zh ? '2rem' : '2.5rem'};color:var(--warm-white);margin:0 0 16px;line-height:1.15}
.pillar p{margin:0;font-size:1.32rem;line-height:${zh ? 1.7 : 1.5};font-weight:300}
.quote{font-family:var(--display);font-style:italic;font-weight:300;font-size:${zh ? '2.1rem' : '2.5rem'};color:var(--violet-light);text-align:center}
/* screenshot pages */
.shot{margin:26px auto 0;display:block;border-radius:16px;border:1px solid rgba(207,200,255,.28);box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 90px rgba(139,124,255,.22);max-height:var(--shot,470px);max-width:100%}
.bul{list-style:none;margin:30px 0 0;padding:0;columns:2;column-gap:56px}
.bul li{break-inside:avoid;position:relative;padding-left:30px;margin:0 0 14px;font-size:${zh ? '1.28rem' : '1.3rem'};line-height:${zh ? 1.55 : 1.4};font-weight:300}
.bul li::before{content:'✦';position:absolute;left:0;top:1px;color:var(--gold);font-size:1rem}
.bul.one{columns:1}
/* usage split */
.split{display:grid;grid-template-columns:1fr 1fr;gap:0;margin-top:26px}
.split .col{padding:0 34px}
.split .col:first-child{padding-left:0}
.split .col:last-child{border-left:1px solid rgba(217,184,119,.45)}
.split h4{font-family:var(--sans);font-weight:300;font-size:1rem;letter-spacing:${zh ? '4px' : '5px'};text-transform:uppercase;color:var(--gold-light);margin:0 0 16px}
.split .bul{margin-top:0;columns:1}
/* plans */
.plans h2{font-size:${zh ? '3.6rem' : '4.4rem'}}
.tiers{display:grid;grid-template-columns:repeat(3,1fr);margin-top:44px}
.tier{padding:0 24px;border-left:1px solid rgba(217,184,119,.45)}
.tier:first-child{padding-left:0;border-left:0}
.tier .lvl{font-size:.9rem;letter-spacing:5px;text-transform:uppercase;color:var(--gold-light);font-weight:300;min-height:1.2em}
.tier .nm{font-family:var(--display);font-weight:400;font-size:${zh ? '2.7rem' : '3.4rem'};color:var(--warm-white);margin:8px 0 0;line-height:1.1}
.tier .tag{display:inline-block;margin-top:8px;font-size:.85rem;letter-spacing:3px;text-transform:uppercase;color:var(--violet-light);font-weight:400;min-height:1.2em}
.tier .price{font-family:var(--display);font-weight:600;font-size:5.6rem;color:var(--gold-light);line-height:1;margin-top:14px}
.tier .price sup{font-size:2rem;vertical-align:top;position:relative;top:.45em;margin-right:2px}
.tier .unit{font-size:.95rem;letter-spacing:2px;text-transform:uppercase;font-weight:300;margin-top:8px;color:var(--body)}
.tier .dt{font-size:1.3rem;margin:22px 0 20px;font-weight:300;line-height:1.45;font-style:italic;font-family:var(--display);color:var(--cream)}
.tier ul{list-style:none;margin:0;padding:0}
.tier li{position:relative;padding-left:26px;margin:0 0 12px;font-size:1.2rem;line-height:1.4;font-weight:300}
.tier li::before{content:'✦';position:absolute;left:0;top:1px;color:var(--gold);font-size:.8rem}
.ent{text-align:center;font-family:var(--display);font-style:italic;font-weight:300;font-size:${zh ? '1.6rem' : '1.9rem'};color:var(--cream);margin-top:30px}
.cta{text-align:center;font-size:1.25rem;font-weight:300;margin-top:14px;line-height:1.6}
.note{text-align:center;font-size:.95rem;font-weight:300;color:#B9B4CF;margin-top:10px;letter-spacing:1px}
${zh ? '.tier .dt,.ent,.quote{font-style:normal !important}' : ''}
`

// ── Markup ───────────────────────────────────────────────────────────────────
const bullets = (items, cls = '') => `<ul class="bul ${cls}">${items.map((t) => `<li>${t}</li>`).join('')}</ul>`
const head = (eyebrow) => `<div class="eyebrow">${eyebrow}</div><div class="rule left"></div>`

function shotPage(c, img, bg, h = 470) {
  return `<section class="page"><div class="bg ${bg}"></div><div class="grid"></div><div class="inner">
    ${head(c.eyebrow)}<h2>${c.title}</h2>
    <img class="shot" style="--shot:${h}px" src="${asset(img)}" alt="${c.alt}">
    ${bullets(c.bullets)}
  </div></section>`
}

function html(t) {
  const zh = t.lang !== 'en'
  const c = t.cover
  const cover = `<section class="page cover"><div class="bg a"></div><div class="grid"></div><div class="inner">
    <div class="mark"><span class="logo">&gt;_</span><div class="eyebrow">${c.eyebrow}</div></div><div class="rule left"></div>
    <div class="spacer"></div>
    <h1>${c.before}<br><em>${c.accent}</em> ${c.after}</h1>
    <div class="lede">${c.lede}</div>
    <div class="spacer"></div>
    <div class="rule"></div>
    <div class="coda" style="margin-top:24px">${c.coda.map((x) => `<span>${x}</span>`).join('<i>✦</i>')}</div>
  </div></section>`

  const i = t.idea
  const idea = `<section class="page idea"><div class="bg b"></div><div class="grid"></div><div class="inner">
    ${head(i.eyebrow)}<h2>${i.title}</h2>
    <div class="body">${i.body}</div>
    <div class="pillars">${i.pillars.map(([h, p]) => `<div class="pillar"><h3>${h}</h3><p>${p}</p></div>`).join('')}</div>
    <div class="spacer"></div>
    <div class="rule"></div>
    <div class="quote" style="margin-top:28px">${i.quote}</div>
  </div></section>`

  const u = t.usage
  const usage = `<section class="page"><div class="bg b"></div><div class="grid"></div><div class="inner">
    ${head(u.eyebrow)}<h2>${u.title}</h2>
    <img class="shot" style="--shot:500px" src="${asset('usage-dark.png')}" alt="${u.alt}">
    <div class="split">
      <div class="col"><h4>${u.forYou}</h4>${bullets(u.you)}</div>
      <div class="col"><h4>${u.forAdmins}</h4>${bullets(u.admins)}</div>
    </div>
  </div></section>`

  const p = t.plans
  const plans = `<section class="page plans"><div class="bg a"></div><div class="grid"></div><div class="inner">
    ${head(p.eyebrow)}<h2>${p.title}</h2>
    <div class="tiers">${p.items
      .map(
        (x) => `<div class="tier"><div class="lvl">${x.level}</div><div class="nm">${x.name}</div>
        <div class="tag">${x.mark || ''}</div>
        <div class="price"><sup>$</sup>${x.price}</div><div class="unit">${p.unit}</div>
        <div class="dt">${x.detail}</div><ul>${x.points.map((s) => `<li>${s}</li>`).join('')}</ul></div>`,
      )
      .join('')}</div>
    <div class="spacer"></div>
    <div class="rule"></div>
    <div class="ent">${p.enterprise}</div>
    <div class="cta">${p.cta}</div>
    <div class="note">${p.note}</div>
  </div></section>`

  return `<!doctype html><html lang="${t.lang}"><head><meta charset="utf-8"><title>${t.brand}</title><style>${css(zh)}</style></head><body>
    ${cover}${idea}${shotPage(t.workspace, 'workspace-light.png', 'a', 530)}${shotPage(t.projects, 'project-editor-light.png', 'b')}${shotPage(t.sessions, 'session-dark.png', 'a', 540)}${usage}${plans}
  </body></html>`
}

app.whenReady().then(async () => {
  for (const key of Object.keys(COPY)) {
    const t = COPY[key]
    const out = path.join(here, t.file)
    const htmlPath = out.replace(/\.pdf$/, '.html')
    fs.writeFileSync(htmlPath, html(t))
    const win = new BrowserWindow({ show: false, width: 1080, height: 1080 })
    await win.loadFile(htmlPath)
    await new Promise((r) => setTimeout(r, 5000)) // let Google Fonts settle
    const pdf = await win.webContents.printToPDF({
      pageSize: { width: 11.25, height: 11.25 }, // 1080px at 96 dpi
      printBackground: true,
      preferCSSPageSize: true,
      margins: { marginType: 'none' },
    })
    fs.writeFileSync(out, pdf)
    win.destroy()
    console.log('wrote', out)
  }
  app.quit()
})
