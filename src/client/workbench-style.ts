/**
 * 工作台设计系统 v3 —— 专业工具风（达芬奇/Premiere DNA）+ Harness 主题自适应。
 *
 * 客户端产物由 `window.__ModuleLoader__` 以 JS 载入，不经过 Harness 的 CSS 打包链，
 * 所以整张样式表内嵌成字符串，由 {@link useWorkbenchStyle} 挂载时注入一次
 * （与 `canvas-style.ts` 的 xyflow 官方样式同一机制）。
 *
 * 设计口径：
 * - **结构专业感**：左图标栏（模式导航）+ 顶栏 + 主区 + 底部状态栏的应用外壳；
 *   1px 发丝线分面板、平面无阴影、圆角收敛 5px、大写微型标签 + 等宽时间码。
 * - **颜色跟随 Harness 主题**（`R-NFR-3`）：所有面色/文字/边框先取 Harness 设计令牌
 *   （`--dsw-alias-*`），取不到退到与文字同源的中间色（`color-mix(currentColor …)`），
 *   浅色/深色都成立；**唯一例外是视频监视器恒深**（媒体惯例：NLE 的节目监视器
 *   在浅色界面里也是黑的，保证调色判断不受 UI 干扰）。
 * - 产物不烧入任何部署事实（服务商名、绝对路径）。
 */

import { useEffect } from 'react'

/** 注入目标 <style> 的 id，保证重复挂载只注入一次。 */
export const WORKBENCH_STYLE_ID = 'dsh-image-video-workbench-style'

/**
 * 样式表版本戳。宿主页面在插件模块热替换/重载时不会卸载文档级 `<style>`，
 * 只要 id 相同就会留下**上一版**样式表；一旦 JSX 已更新、CSS 还是旧的，
 * 界面就会出现"新旧混排"（旧规则给新结构定位，标签和控件错行）。
 * 所以注入时不做"已存在就跳过"，而是比对版本戳、不一致就整表覆盖。
 */
export const WORKBENCH_STYLE_VERSION = '2027-01-01.1'

/** 整张工作台样式表（类名统一 `iv-` 前缀，作用域根为 `.iv`）。 */
export const WORKBENCH_STYLE = `
.iv{
  /* 面色必须**不透明**：浮层叠在内容上时，任何透明底都会把底下的文字透出来。
     Harness 的层级令牌是 bg-layer-1/2/3（不是 bg-l1/bg-l2，写错会静默退到
     "4% 叠色"这种近乎透明的兜底，浮层就变成毛玻璃看穿）。 */
  --iv-panel:var(--dsw-alias-bg-layer-1,color-mix(in srgb,currentColor 4%,transparent));
  /* 抬升面：在不透明底上叠一点文字色，浅色主题得到浅灰、深色主题得到浅一档的灰，
     两个主题都不再依赖"哪一档令牌在浅色主题里其实也是纯白"这种巧合。 */
  --iv-panel-2:color-mix(in srgb,var(--iv-panel) 94%,var(--iv-tx));
  --iv-panel-3:color-mix(in srgb,var(--iv-panel) 88%,var(--iv-tx));
  /* 浮动面（对话框/弹层）：比面板再高一点，且恒不透明。 */
  --iv-surface:color-mix(in srgb,var(--iv-panel) 96%,var(--iv-tx));
  --iv-line:var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 13%,transparent));
  --iv-line-2:var(--dsw-alias-border-l3,color-mix(in srgb,currentColor 22%,transparent));
  --iv-tx:var(--dsw-alias-label-primary,currentColor);
  --iv-tx2:var(--dsw-alias-label-secondary,color-mix(in srgb,currentColor 76%,transparent));
  /* 三级文字用于 11–13px 的小号说明，Harness 的 tertiary 在浅色主题实测 #81858c，
     白底只有 3.70:1，不达 WCAG AA 正文 4.5:1。这里按当前主题文字/面板混色，
     浅色与深色主题都自动得到够深的弱化色，不依赖宿主令牌的具体取值。 */
  --iv-tx3:color-mix(in srgb,var(--iv-tx) 68%,var(--iv-panel));
  /* 动作色：Harness 的 brand-primary 在两个主题下都是近中性色（浅色主题=近黑），
     那是它"主按钮=黑底白字"的极简口径；工作台要的是可辨识的蓝色动作色，
     所以取 Harness 为"彩色动作"准备的 info 令牌（浅色=#4176E6 / 深色=#7AAAFF），
     并按主题配前景色（浅色白字 / 深色黑字），保证对比度达标。 */
  --iv-acc:var(--dsw-alias-button-info-fill,#4176e6);
  --iv-acc-deep:var(--dsw-alias-button-info-hover,#3f57d6);
  --iv-on-acc:var(--dsw-alias-label-primary-foreground,#ffffff);
  /* 中性主按钮（黑底白字）单独留一个令牌，供"确认类"次要动作使用。 */
  --iv-solid:var(--dsw-alias-button-primary-fill,#1f1f1f);
  --iv-on-solid:var(--dsw-alias-label-primary-inverted,#ffffff);
  --iv-solid-hover:var(--dsw-alias-button-primary-hover,#3a3a3a);
  --iv-ok:var(--dsw-alias-state-success-primary,#2ba471);
  --iv-warn:var(--dsw-alias-state-warn-primary,#c07d00);
  --iv-danger:var(--dsw-alias-state-error-primary,#e5534b);
  /* 文字专用档：原色留给边框/底色/播放头，前景文字按主题文字色加深一档，
     12px 的强调链接与琥珀/绿色徽章才能在白底过 WCAG AA 4.5:1。 */
  --iv-acc-text:color-mix(in srgb,var(--iv-acc) 86%,var(--iv-tx));
  --iv-warn-text:color-mix(in srgb,var(--iv-warn) 55%,var(--iv-tx));
  --iv-ok-text:color-mix(in srgb,var(--iv-ok) 55%,var(--iv-tx));
  --iv-danger-text:color-mix(in srgb,var(--iv-danger) 88%,var(--iv-tx));
  --iv-acc-soft:color-mix(in srgb,var(--iv-acc) 11%,transparent);
  --iv-ok-soft:color-mix(in srgb,var(--iv-ok) 11%,transparent);
  --iv-warn-soft:color-mix(in srgb,var(--iv-warn) 11%,transparent);
  --iv-danger-soft:color-mix(in srgb,var(--iv-danger) 10%,transparent);
  --iv-monitor:#0a0b0d;
  /* 监视器底色在浅色/深色主题都是近黑；空态文字不能跟 --iv-tx 走（浅色主题会是近黑，几乎看不见）。 */
  --iv-on-monitor:#e8eaf0;
  /* 顶栏实际高度（两行：对象行 + 视图标签栏）。浮层要贴在顶栏下方，只能靠这个值定位；
     改顶栏排版时必须同步，否则窄档浮层会压住顶栏或留空。窄档换行后在容器查询里逐档覆盖。 */
  --iv-top-h:80px;
  --iv-r:8px;
  --iv-mono:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);
  /* ---- 间距：2px 偶数节奏，6 档。组件内微间距也用同一套，避免"再来一个 7px" ---- */
  --iv-sp-1:2px;--iv-sp-2:4px;--iv-sp-3:6px;--iv-sp-4:8px;--iv-sp-5:10px;--iv-sp-6:12px;
  /* ---- 字号：角色 = 字号 + 字重（行高留给具体排版）。micro=微型标签/时间码，
     tick=刻度专用（等宽数字密集，8px 是唯一允许低于 9px 的位置） ---- */
  --iv-fs-root:12px;--iv-fs-metric:16px;--iv-fs-title:13px;--iv-fs-lead:14px;--iv-fs-strong:12px;
  --iv-fs-body:11px;--iv-fs-meta:10.5px;--iv-fs-micro:9px;--iv-fs-tick:8px;
  --iv-fw-regular:400;--iv-fw-medium:600;--iv-fw-bold:700;
  /* ---- 圆角：8px 是默认档（--iv-r），以下为其余五档 ---- */
  --iv-r-xs:4px;--iv-r-sm:6px;--iv-r-lg:10px;--iv-r-xl:14px;--iv-r-pill:999px;
  /* ---- 层级：只在插件自己的层叠上下文内有效（portal 出去要另算） ---- */
  --iv-z-sticky:2;--iv-z-playhead:5;--iv-z-tip:40;--iv-z-overlay:60;
  --iv-z-canvas-hud:6;--iv-z-canvas-pop:8;
  /* 层级语义表（三 pane 共用）：6=抽屉/画布 HUD · 8=画布内浮层 · 40=非模态 popover · 60=仅模态/全屏/遮罩 */
  --iv-z-drawer:6;
  /* ---- 动效：100/120/300ms 三档；prefers-reduced-motion 下统一关掉 ---- */
  --iv-dur-1:100ms;--iv-dur-2:120ms;--iv-dur-3:300ms;--iv-ease:cubic-bezier(.2,.8,.3,1);
  /* ---- 阴影：acc 两档给主按钮，2/3 给气泡与浮层；
     监视器内嵌阴影与帮助浮层的 tx 色阴影语义不同，保留裸值 ---- */
  --iv-shadow-acc:0 1px 2px color-mix(in srgb,var(--iv-acc) 40%,transparent);
  --iv-shadow-acc-hover:0 2px 6px color-mix(in srgb,var(--iv-acc) 45%,transparent);
  --iv-shadow-2:0 8px 24px color-mix(in srgb,#000 30%,transparent);
  --iv-shadow-3:0 18px 46px color-mix(in srgb,#000 30%,transparent),0 2px 8px color-mix(in srgb,#000 16%,transparent);
  /* 根容器必须自己撑满：宿主把 tab 内容挂进 display:flex + flex-direction:column 的容器，
     中间那层包装是 display:contents（不产生盒子），于是 .iv 直接成为 flex item；
     只写 height:100% 时宽度会收缩到内容最小宽（实测 8px，整个工作台被压成一条竖线，
     看起来就是"插件打不开"）。width:100% + min-width:0 让它在任何宿主布局下都撑满可用宽度。 */
  display:flex;flex-direction:column;width:100%;min-width:0;height:100%;box-sizing:border-box;overflow:hidden;
  position:relative;container-type:inline-size;container-name:iv-panel;
  font:inherit;color:var(--iv-tx);font-size:var(--iv-fs-root);line-height:1.5;
}
.iv *,.iv *::before,.iv *::after{box-sizing:border-box}
.iv p{margin:0}.iv h3{margin:0}.iv ul{margin:0;padding:0;list-style:none}
/* 滚动条样式必须只命中伪元素。此前把「根选择器」和「后代滚动条伪元素」写进同一个
   分组选择器，结果第一个选择器命中的是**元素本身**——根容器被设成 width/height:8px
   （滚动条尺寸），整个工作台塌缩成一条竖线（真机实测 8×8px，表现为"插件打不开"）。 */
.iv::-webkit-scrollbar,.iv ::-webkit-scrollbar{width:8px;height:8px}
.iv::-webkit-scrollbar-thumb,.iv ::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 22%,transparent);border-radius:var(--iv-r-sm);border:2px solid transparent;background-clip:content-box}
.iv::-webkit-scrollbar-thumb:hover,.iv ::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,currentColor 34%,transparent);background-clip:content-box}
.iv::-webkit-scrollbar-track,.iv ::-webkit-scrollbar-track{background:transparent}
.iv ::selection{background:color-mix(in srgb,var(--iv-acc) 30%,transparent)}
.iv :focus-visible{outline:none;box-shadow:0 0 0 2px var(--iv-panel-2,#fff),0 0 0 4px color-mix(in srgb,var(--iv-acc) 55%,transparent)}
.iv-ico{flex:none;display:block}
.iv-mono{font-family:var(--iv-mono);font-variant-numeric:tabular-nums}
.iv-micro{font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-bold);letter-spacing:.11em;color:var(--iv-tx3);text-transform:uppercase;white-space:nowrap}
.iv-meta{font-size:var(--iv-fs-body);color:var(--iv-tx3)}
.iv-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
/* ============ 应用外壳：顶栏 ============ */
/* 整条顶栏都是窗口拖拽把手：Electron 里按住任意空白处即可移动窗口。
   拖拽区会吞掉鼠标事件，所以里面的控件统一 no-drag 交回给页面；
   代价是桌面端顶栏的双击交给系统（缩放/最大化），双击全屏只在浏览器里保留。 */
.iv-top{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3) var(--iv-sp-5);padding:7px 10px;
  background:var(--iv-panel);border-bottom:1px solid var(--iv-line);flex:none;
  -webkit-app-region:drag;user-select:none;cursor:default}
.iv-top :is(button,a,input,select,textarea,summary,[role='button'],[role='tab'],[role='menuitem'],
  [role='combobox'],[role='textbox'],[role='switch'],[role='checkbox'],[tabindex]){
  -webkit-app-region:no-drag}
/* 浮层会盖住顶栏这段拖拽区，而 Electron 的 drag region 是**按几何区域**算的、不看
   z-index：浮层画在上面也照样被当成「拖窗口」，里面的按钮点不动（模型详情的关闭按钮
   就是这么失效的）。所以凡是铺到顶栏的浮层，整层声明 no-drag 把拖拽区挖掉。 */
:is(.iv-details-mask,.iv-help-mask,.iv-preview-backdrop,.iv-dock-preview--expanded,.iv-workflow--max){
  -webkit-app-region:no-drag}
.iv-brand{display:flex;align-items:center;gap:var(--iv-sp-4);min-width:0}
.iv-brand-text{display:flex;flex-direction:column;min-width:0;line-height:1.25}
.iv-brand-name{font-size:var(--iv-fs-title);font-weight:var(--iv-fw-medium);letter-spacing:.01em;white-space:nowrap}
.iv-brand-sub{font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);letter-spacing:.11em;color:var(--iv-tx3);white-space:nowrap;text-transform:uppercase}
.iv-top-sep{width:1px;height:18px;background:var(--iv-line-2);flex:none}
.iv-proj{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3);min-width:0}
/* 剧集（父级）与集（子级）是两块独立分组，顶栏列间距 + 竖线把它们分开 */
.iv-episode{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3);min-width:0}
.iv-newform{display:flex;align-items:center;gap:var(--iv-sp-2)}
.iv-newform .iv-input{width:108px}
.iv-top-meta{margin-left:auto;display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
.iv-rename{display:flex;align-items:center;gap:var(--iv-sp-3);padding:6px 10px;background:var(--iv-panel);
  border-bottom:1px solid var(--iv-line);flex:none;color:var(--iv-tx3)}
.iv-rename .iv-input{flex:1;min-width:140px;max-width:340px;color:var(--iv-tx)}
/* 改名行：输入框与两个按钮统一 26px 高，视觉上是一条齐平的编辑带 */
.iv-rename .iv-btn{height:26px;padding:0 11px;font-size:var(--iv-fs-body)}
.iv-rename .iv-btn--acc{min-width:52px}

/* P2 删除二次确认条：危险色左边框 + 柔和底，写明连带数量与不可恢复 */
.iv-remove-confirm{display:flex;align-items:center;gap:var(--iv-sp-3);padding:8px 12px;flex:none;
  background:var(--iv-danger-soft);border-bottom:1px solid color-mix(in srgb,var(--iv-danger) 40%,transparent);
  border-left:3px solid var(--iv-danger);color:var(--iv-tx)}
.iv-remove-confirm-text{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--iv-sp-1);flex:1;min-width:0;font-size:var(--iv-fs-body);line-height:1.5}
.iv-remove-confirm-text strong{color:var(--iv-danger-text);font-weight:var(--iv-fw-medium)}
.iv-remove-confirm-text .iv-remove-confirm-irrev{color:var(--iv-danger-text);font-weight:var(--iv-fw-medium)}
.iv-remove-confirm-actions{display:flex;gap:var(--iv-sp-2);flex:none}

/* P2 同名剧集合并弹层：重复组列表 + 保留选择 */
.iv-dupe-groups{display:flex;flex-direction:column;gap:var(--iv-sp-2);max-height:320px;overflow:auto}
.iv-dupe-group{border:1px solid var(--iv-line-2);border-radius:var(--iv-r);padding:8px 10px;background:var(--iv-panel-2)}
.iv-dupe-group-name{font-weight:var(--iv-fw-medium);color:var(--iv-tx);margin-bottom:6px}
.iv-dupe-group-row{display:flex;align-items:center;gap:var(--iv-sp-2);padding:4px 0;font-size:var(--iv-fs-body)}
.iv-dupe-group-row .iv-mono{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ============ 应用外壳：顶栏模式导航 + 主区 + 展示列 ============ */
/* 主面板占满整块区域：body 是「创作区 1fr + 展示列 380px」两栏 */
.iv-body{display:grid;grid-template-columns:minmax(0,1fr) 380px;flex:1;min-height:0;min-width:0}
/* 展示列常态在 DOM 里（关掉只加 --off 变 display:none），所以收起时按 --off 把宽度还给主区，只留一条展开窄条 */
.iv-body:has(> .iv-dock-col--off){grid-template-columns:minmax(0,1fr) 26px}
.iv-main{min-width:0;overflow:auto;scrollbar-gutter:stable;display:flex;flex-direction:column}

/* 顶栏：模式分段控件 + 右侧工具 */
.iv-modes{display:flex;align-items:center;gap:var(--iv-sp-1);padding:2px;border-radius:var(--iv-r-sm);
  background:var(--iv-panel-2);flex:none}
.iv-modes-btn{height:24px;padding:0 10px;border-radius:calc(var(--iv-r-sm) - 2px);display:inline-flex;
  align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);color:var(--iv-tx3);background:transparent;
  border:0;cursor:pointer;white-space:nowrap;transition:background var(--iv-dur-1),color var(--iv-dur-1)}
.iv-modes-btn:hover{color:var(--iv-tx)}
.iv-modes-btn.on{background:var(--iv-panel);color:var(--iv-tx);font-weight:var(--iv-fw-medium);
  box-shadow:0 1px 2px rgba(0,0,0,.08)}
.iv-top-tools{display:flex;align-items:center;gap:var(--iv-sp-1);flex:none}
.iv-btn--on{background:var(--iv-acc-soft)!important;color:var(--iv-acc-text)!important}

/* 展示列：竖排 5 块，独立滚动 */
.iv-dock-col{min-width:0;display:flex;flex-direction:column;min-height:0;
  border-left:1px solid var(--iv-line);background:var(--iv-panel)}
.iv-dock-col--off{display:none}
/* 收起后的常驻窄条：留在原位，点一下就展开回来，不用回到顶栏按钮 */
.iv-dock-rail{min-width:0;display:flex;border-left:1px solid var(--iv-line);background:var(--iv-panel)}
.iv-dock-rail-btn{flex:1;display:flex;flex-direction:column;align-items:center;gap:var(--iv-sp-3);
  padding:10px 0;border:0;background:transparent;color:var(--iv-tx3);cursor:pointer;font:inherit;
  transition:background var(--iv-dur-2) ease,color var(--iv-dur-2) ease}
.iv-dock-rail-btn:hover{background:var(--iv-panel-3);color:var(--iv-tx)}
.iv-dock-rail-btn:focus-visible{outline:2px solid var(--iv-acc);outline-offset:-2px}
.iv-dock-rail-title{writing-mode:vertical-rl;font-size:var(--iv-fs-micro);letter-spacing:.4px;
  text-transform:uppercase;white-space:nowrap}
.iv-dock-rail-btn .iv-ico{transform:rotate(180deg)}
/* 整行就是一个收起按钮：标题 + 右端箭头，点哪都能收 */
.iv-dock-head{flex:none;display:flex;align-items:center;gap:var(--iv-sp-3);padding:0 10px;height:34px;width:100%;
  border:0;border-bottom:1px solid var(--iv-line);background:transparent;color:inherit;font:inherit;text-align:left;
  cursor:pointer;transition:background var(--iv-dur-2) ease,color var(--iv-dur-2) ease}
.iv-dock-head:hover{background:var(--iv-panel-3);color:var(--iv-tx)}
.iv-dock-head:focus-visible{outline:2px solid var(--iv-acc);outline-offset:-2px}
.iv-dock-title{font-size:var(--iv-fs-micro);color:var(--iv-tx3);letter-spacing:.4px;text-transform:uppercase}
.iv-dock-head .iv-ico{margin-left:auto;color:var(--iv-tx3)}
.iv-dock{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:var(--iv-sp-3);
  padding:var(--iv-sp-3);align-items:stretch}
.iv-dock > .iv-pane{flex:none}
.iv-dock .iv-pane-body{max-height:none}
/* 展示列块折叠：标题行常驻，其余兄弟节点压到零高（PaneBoundary 健康时零包裹，head 是直接子节点）。
   不用 display:none：折叠块里的行仍要能被用例与读屏软件按角色找到，只是视觉上收起。 */
.iv-pane--folded{overflow:hidden;gap:0 !important}
/* 2026-12-20：VirtualList 给 ul 写了内联 max-height:240px，主题层又把 pane 的 gap 调到 14px。
   普通 height/max-height 声明被内联样式与主题间距架空——素材库折叠后仍留一大块空白，
   技能库只有一个子项所以看着正常。折叠态必须强约束到 0，所有面板收起后高度才一致。 */
.iv-pane--folded > .iv-pane-head ~ *{height:0 !important;max-height:0 !important;min-height:0 !important;
  margin:0 !important;padding:0 !important;border:0 !important;opacity:0;overflow:hidden;pointer-events:none}
.iv-pane-fold .iv-ico{transition:transform var(--iv-dur-2) ease}
.iv-pane-fold[aria-expanded="false"] .iv-ico{transform:rotate(-90deg)}
/* 预览舞台：固定高度，媒体按 contain 收进框内，不再被图片原始比例撑高 */
.iv-dock-preview{height:320px;display:flex;align-items:center;justify-content:center;overflow:hidden;
  border-radius:var(--iv-r-sm);background:var(--iv-monitor)}
.iv-dock-preview .iv-empty{height:100%}
.iv-dock .iv-dock-preview img,.iv-dock .iv-dock-preview video{width:100%;height:100%;object-fit:contain;
  border-radius:var(--iv-r-sm);background:transparent}
/* 引用列表点选后的预览：视频先给首帧缩略图，点画面任意位置切到带控制的播放器 */
/* 首帧与播放按钮叠在同一格：默认 grid 自动排布会把按钮排到视频下方（框内还剩半截空白） */
/* 整块是一个 button：点画面、播放键、文件名都进播放，光标也统一成可点的手型 */
.iv-dock .iv-dock-preview .iv-preview-video-thumb{display:grid;padding:0;border:0;background:transparent;
  color:inherit;font:inherit;text-align:inherit;cursor:pointer}
.iv-preview-video-thumb{position:relative;width:100%;height:100%;display:grid;place-items:center;grid-template:minmax(0,1fr)/minmax(0,1fr)}
.iv-preview-video-thumb video,.iv-preview-video-thumb .iv-preview-play{grid-area:1/1}
.iv-preview-video-thumb video{width:100%;height:100%;object-fit:contain;filter:brightness(.76)}
.iv-preview-video-thumb:hover video{filter:brightness(.86)}
.iv-preview-play{display:grid;place-items:center;width:56px;height:56px;padding:0;border:1px solid color-mix(in srgb,var(--iv-on-solid) 76%,transparent);
  border-radius:var(--iv-r-pill);background:color-mix(in srgb,var(--iv-solid) 88%,transparent);color:var(--iv-on-solid);
  box-shadow:var(--iv-shadow-2);transition:transform var(--iv-dur-2) ease,background var(--iv-dur-2) ease}
/* 播放键只是视觉标记（父级 button 才是点击目标），悬停放大跟着父级走 */
.iv-preview-video-thumb:hover .iv-preview-play{background:var(--iv-solid-hover);transform:scale(1.06)}
.iv-preview-video-thumb:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px}
.iv-preview-play .iv-ico{margin-left:2px}
.iv-preview-video-name{position:absolute;left:var(--iv-sp-4);bottom:var(--iv-sp-3);max-width:calc(100% - 32px);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--iv-on-solid);font-size:var(--iv-fs-meta);opacity:.8}
/* 双击放大：舞台抬成覆盖视口的浮层，遮罩点一下 / Esc 还原 */
.iv-preview-backdrop{position:fixed;inset:0;z-index:var(--iv-z-overlay);background:color-mix(in srgb,#0b0d12 55%,transparent)}
.iv-dock-preview--expanded{position:fixed;inset:var(--iv-sp-5);z-index:var(--iv-z-overlay);height:auto;
  padding:var(--iv-sp-5);background:var(--iv-monitor);box-shadow:var(--iv-shadow-3);border-radius:var(--iv-r-sm)}
.iv-dock-preview--expanded .iv-dock-preview img,.iv-dock-preview--expanded .iv-dock-preview video{border-radius:var(--iv-r-sm)}
@media (prefers-reduced-motion:reduce){.iv-preview-play{transition:none}.iv-preview-video-thumb:hover .iv-preview-play{transform:none}}

/* 窄档（面板 <900）：展示列变浮层，由顶栏按钮开合 */
@container iv-panel (max-width:900px){
  .iv-body{grid-template-columns:minmax(0,1fr)}
  /* 窄档没有常驻列：收起时不留窄条，宽度全给主区（展开仍走顶栏按钮） */
  .iv-body:has(> .iv-dock-col--off){grid-template-columns:minmax(0,1fr)}
  .iv-dock-rail{display:none}
  /* 窄档顶栏第一行会换行，高度随宽度变化：按实测值逐档覆盖 --iv-top-h，
     让浮层始终贴在新顶栏下方（改动顶栏压缩规则后必须重新量）。 */
  .iv-dock-col{--iv-top-h:114px;position:absolute;right:8px;top:var(--iv-top-h);bottom:8px;width:min(360px,calc(100% - 16px));z-index:var(--iv-z-tip);
    border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xl);box-shadow:var(--iv-shadow-3);overflow:hidden}
}
@container iv-panel (max-width:700px){
  .iv-dock-col{--iv-top-h:124px}
}
@container iv-panel (max-width:540px){
  .iv-dock-col{--iv-top-h:158px}
}
/* 更窄时顶栏会折成 4–5 行，任何固定像素都会失准：改成贴底浮层，从下往上占 58%，
   结构上不可能压到顶栏。 */
@container iv-panel (max-width:440px){
  .iv-dock-col{top:auto;height:min(58%,calc(100% - 228px))}
}

/* ============ 控件 ============ */
.iv-btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--iv-sp-2);height:23px;padding:0 9px;
  border-radius:var(--iv-r);border:1px solid var(--iv-line-2);background:var(--iv-panel-2);color:var(--iv-tx2);
  font:inherit;font-size:var(--iv-fs-body);cursor:pointer;white-space:nowrap;
  transition:background var(--iv-dur-2) ease,border-color var(--iv-dur-2) ease,color var(--iv-dur-2) ease}
.iv-btn:hover:not(:disabled){border-color:color-mix(in srgb,currentColor 35%,transparent);color:var(--iv-tx);background:var(--iv-panel-3)}
.iv-btn:disabled{opacity:.42;cursor:not-allowed}
.iv-btn--acc{background:var(--iv-solid);border-color:transparent;color:var(--iv-on-solid);font-weight:var(--iv-fw-medium);
  box-shadow:0 1px 2px color-mix(in srgb,var(--iv-solid) 26%,transparent)}
.iv-btn--acc:hover:not(:disabled){background:var(--iv-solid-hover);color:var(--iv-on-solid);border-color:transparent;
  box-shadow:0 2px 6px color-mix(in srgb,var(--iv-solid) 28%,transparent)}
.iv-btn--acc:active:not(:disabled){box-shadow:none}
.iv-btn--acc:disabled{background:var(--iv-panel-3);box-shadow:none;color:var(--iv-tx3)}
.iv-btn--danger{color:var(--iv-danger-text);border-color:color-mix(in srgb,var(--iv-danger) 45%,transparent);background:var(--iv-danger-soft)}
.iv-btn--danger:hover:not(:disabled){background:color-mix(in srgb,var(--iv-danger) 16%,transparent);border-color:var(--iv-danger);color:var(--iv-danger-text)}
/* P2：删除入口平时弱红警示，确认时才升级为 iv-btn--danger */
.iv-btn--danger-quiet{color:color-mix(in srgb,var(--iv-danger) 78%,var(--iv-tx3));border-color:transparent;background:transparent}
.iv-btn--danger-quiet:hover:not(:disabled){color:var(--iv-danger-text);border-color:color-mix(in srgb,var(--iv-danger) 35%,transparent);background:var(--iv-danger-soft)}
.iv-btn--ghost{background:transparent;border-color:transparent;color:var(--iv-tx3)}
.iv-btn--ghost:hover:not(:disabled){background:var(--iv-panel-3);color:var(--iv-tx)}
.iv-btn--icon{width:23px;padding:0}
.iv-btn--sm{height:20px;padding:0 7px;font-size:var(--iv-fs-meta);gap:var(--iv-sp-2)}
.iv-btn--sm.iv-btn--icon{width:20px;padding:0}
.iv-btn--lg{height:30px;padding:0 16px;font-size:var(--iv-fs-title);font-weight:var(--iv-fw-medium);gap:var(--iv-sp-3)}
.iv-btn--lg.iv-btn--icon{width:30px;padding:0}
.iv-btn--acc.iv-btn--lg{box-shadow:var(--iv-shadow-acc-hover)}
.iv-btn--acc.iv-btn--lg:active:not(:disabled){box-shadow:var(--iv-shadow-acc);transform:translateY(1px)}
/* 进行中必须"活"：满不透明 + 旋转环，不套用 disabled 的 42% 灰 */
.iv-btn--busy{pointer-events:none;cursor:progress}
.iv-btn--busy::before{content:'';width:12px;height:12px;border-radius:50%;flex:none;
  border:2px solid color-mix(in srgb,currentColor 32%,transparent);border-top-color:currentColor;
  animation:iv-spin .7s linear infinite}
@keyframes iv-spin{to{transform:rotate(360deg)}}
.iv-btn--acc.iv-btn--busy{opacity:1;background:var(--iv-acc);color:var(--iv-on-acc);box-shadow:var(--iv-shadow-acc-hover)}
.iv-btn--acc.iv-btn--lg.iv-btn--busy{opacity:1;background:var(--iv-acc);color:var(--iv-on-acc);box-shadow:var(--iv-shadow-acc-hover)}
.iv-btn--sm.iv-btn--busy::before{width:10px;height:10px;border-width:1.5px}
@media (prefers-reduced-motion:reduce){.iv-btn--busy::before{animation:none}}
.iv-input,.iv-select{height:23px;min-width:0;border-radius:var(--iv-r);border:1px solid var(--iv-line-2);
  background:var(--iv-panel-2);color:var(--iv-tx);font:inherit;font-size:var(--iv-fs-body);padding:0 8px;
  transition:border-color var(--iv-dur-2) ease}
.iv-input::placeholder{color:var(--iv-tx3)}
.iv-input:hover,.iv-select:hover{border-color:color-mix(in srgb,currentColor 35%,transparent)}
.iv-input:focus,.iv-select:focus{outline:none;border-color:var(--iv-acc)}
.iv-select{appearance:none;-webkit-appearance:none;padding-right:22px;cursor:pointer;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M1 1l3 3 3-3' fill='none' stroke='%238e96a3' stroke-width='1.4' stroke-linecap='round'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-position:right 7px center}
.iv-textarea{min-height:42px;height:auto;padding:5px 8px;line-height:1.45;resize:vertical}
/* 文本域高度归 rows 管：否则 .iv-input 的 23px 会把每个多行输入压成单行条 */
textarea.iv-input{height:auto;padding:4px 8px;line-height:1.45;resize:vertical}
.iv-select--sm{height:20px;padding:0 18px 0 6px;font-size:var(--iv-fs-meta)}
.iv-toolbar--export .iv-field{grid-template-columns:auto minmax(56px,72px);gap:var(--iv-sp-2)}
.iv-toolbar--export .iv-field-label{font-size:var(--iv-fs-meta)}
.iv-check{display:inline-flex;align-items:center;gap:var(--iv-sp-3);font-size:var(--iv-fs-body);color:var(--iv-tx2);cursor:pointer;user-select:none;white-space:nowrap}
.iv-check input{accent-color:var(--iv-acc);width:12px;height:12px;margin:0}
.iv-scrub{flex:1;height:14px;appearance:none;-webkit-appearance:none;background:transparent;cursor:pointer;min-width:60px}
.iv-scrub::-webkit-slider-runnable-track{height:3px;border-radius:var(--iv-r-xs);background:var(--iv-panel-3)}
.iv-scrub::-webkit-slider-thumb{-webkit-appearance:none;width:11px;height:11px;margin-top:-4px;border-radius:50%;
  background:var(--iv-warn);border:2px solid var(--iv-panel)}
.iv-color{width:24px;height:20px;padding:0;border:1px solid var(--iv-line-2);border-radius:var(--iv-r-sm);background:var(--iv-panel-2);cursor:pointer}

/* ============ 徽章 ============ */
.iv-chip{display:inline-flex;align-items:center;gap:var(--iv-sp-2);height:19px;padding:0 8px;border-radius:var(--iv-r-pill);
  border:1px solid var(--iv-line-2);background:var(--iv-panel-2);font-size:var(--iv-fs-meta);color:var(--iv-tx2);white-space:nowrap}
.iv-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.iv-chip--ok{color:var(--iv-ok-text);border-color:color-mix(in srgb,var(--iv-ok) 35%,transparent);background:var(--iv-ok-soft)}
.iv-chip--warn{color:var(--iv-warn-text);border-color:color-mix(in srgb,var(--iv-warn) 35%,transparent);background:var(--iv-warn-soft)}
.iv-chip--err{color:var(--iv-danger-text);border-color:color-mix(in srgb,var(--iv-danger) 35%,transparent);background:var(--iv-danger-soft)}
.iv-chip--run{color:var(--iv-info);border-color:color-mix(in srgb,var(--iv-info) 35%,transparent);background:color-mix(in srgb,var(--iv-info) 12%,transparent)}
.iv-chip--run .iv-dot{animation:iv-pulse 1.2s ease-in-out infinite}
@keyframes iv-pulse{0%,100%{opacity:1}50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){.iv-chip--run .iv-dot{animation:none}.iv-btn,.iv-row,.iv-clip{transition:none}}
.iv-badge{display:inline-flex;align-items:center;gap:var(--iv-sp-2);padding:0 7px;height:17px;border-radius:var(--iv-r-pill);
  border:1px solid var(--iv-line);background:var(--iv-panel-2);font-size:var(--iv-fs-micro);color:var(--iv-tx3);white-space:nowrap}
.iv-notice{display:flex;align-items:flex-start;gap:var(--iv-sp-4);padding:7px 11px;border-radius:var(--iv-r);
  font-size:var(--iv-fs-body);border:1px solid var(--iv-line);background:var(--iv-panel-2);color:var(--iv-tx2);flex:none}
.iv-notice--error{color:var(--iv-danger-text);background:var(--iv-danger-soft);border-color:color-mix(in srgb,var(--iv-danger) 35%,transparent)}
/* 阻塞级：比 error 更响——左红条 + 更大呼吸，用于"已阻止生成" */
.iv-notice--block{border-left:3px solid var(--iv-danger);padding:var(--iv-sp-4) var(--iv-sp-5);font-weight:var(--iv-fw-medium)}
.iv-notice .iv-ico{margin-top:2px}
/* P1-5：节点重跑后的可更新提示条（常驻时间轴头部下方，不遮轨道） */
.iv-timeline-updates{align-items:center;gap:var(--iv-sp-3);padding:6px 10px;
  border-bottom:1px solid var(--iv-line);background:var(--iv-panel-2)}

/* 演示模式提示条：常驻一行，说清数据来历并给出清除 / 重新载入入口。
   取 info 色而非 success：这是持续的状态说明，不是一次性的"操作成功"。 */
.iv-demo-banner{display:flex;align-items:center;gap:var(--iv-sp-3);flex:none;
  padding:5px 10px;border-bottom:1px solid var(--iv-line);
  font-size:var(--iv-fs-micro);color:var(--iv-info);
  background:color-mix(in srgb,var(--iv-info) 9%,var(--iv-panel))}
.iv-demo-banner-text{min-width:0;flex:1}
.iv-demo-banner-actions{display:flex;align-items:center;gap:var(--iv-sp-1);flex:none}
.iv-demo-banner--idle{color:var(--iv-tx3);background:var(--iv-panel-2)}
/* 收起按钮：权重压到最低（平时半透明），不和右侧动作按钮抢注意力 */
.iv-demo-banner-close{display:inline-flex;flex:none;align-items:center;justify-content:center;
  width:18px;height:18px;padding:0;border:0;border-radius:var(--iv-r-xs);
  background:transparent;color:inherit;opacity:.5;cursor:pointer}
.iv-demo-banner-close:hover{opacity:1;background:color-mix(in srgb,currentColor 14%,transparent)}
.iv-demo-banner-close:focus-visible{opacity:1;outline:2px solid var(--iv-acc);outline-offset:1px}

/* ============ 模型详情弹窗 ============ */
/* 内容量跟着服务商目录走（12 张卡 + 文本/语音模型），无法预估高度：
   遮罩 + 定高弹窗 + 正文内部滚动，标题栏固定，关掉就回到工作台。 */
.iv-details-mask{position:fixed;inset:0;z-index:var(--iv-z-overlay);display:grid;place-items:center;
  padding:16px;background:color-mix(in srgb,var(--iv-tx) 22%,transparent)}
.iv-details{display:flex;flex-direction:column;width:min(1120px,100%);max-height:84vh;min-height:0;
  overflow:hidden;border:1px solid var(--iv-line-2);border-radius:var(--iv-r);
  background:var(--iv-surface);box-shadow:0 10px 32px color-mix(in srgb,var(--iv-tx) 26%,transparent)}
.iv-details-head{display:flex;flex:none;align-items:center;gap:var(--iv-sp-3);
  padding:8px var(--iv-sp-5);border-bottom:1px solid var(--iv-line)}
.iv-details-title{display:inline-flex;align-items:center;gap:var(--iv-sp-2);
  font-size:var(--iv-fs-strong);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-details-title .iv-ico{color:var(--iv-acc-text)}
.iv-details-head .iv-btn{margin-left:auto}
/* 正文是唯一的滚动容器：min-height:0 不能省，否则 flex 子项不肯收缩、滚动条不出现 */
.iv-details-body{flex:1 1 auto;min-height:0;overflow:auto;scrollbar-gutter:stable;
  padding:var(--iv-sp-3) var(--iv-sp-5) var(--iv-sp-5)}
.iv-details-foot{display:flex;flex:none;justify-content:flex-end;gap:var(--iv-sp-2);
  padding:8px var(--iv-sp-5);border-top:1px solid var(--iv-line)}
/* P2 同名剧集入口徽标 */
.iv-dupe-merge-btn{display:inline-flex;align-items:center;gap:var(--iv-sp-1);white-space:nowrap}
.iv-dupe-badge{display:inline-flex;align-items:center;height:16px;padding:0 5px;border-radius:var(--iv-r-sm);
  font-size:var(--iv-fs-meta);background:var(--iv-warn-soft,var(--iv-danger-soft));color:var(--iv-warn-text,var(--iv-danger))}

/* ============ 生效参数摘要条 + 弹层 ============ */
/* 摘要条同时是弹层的定位容器：这样弹层宽度按**栏宽**算，窄侧栏里也不会溢出/被裁。 */
.iv-defaults{position:relative;container:iv-defaults/inline-size;
  display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-1) var(--iv-sp-5);padding:6px 10px;flex:none;
  border-bottom:1px solid var(--iv-line);background:var(--iv-panel);font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
/* 标题自成一块：左边图标 + 名称 + 一句用途，右边竖线隔开参数。
   原版把「当前生效参数」和六个参数平铺，读起来像第七个参数。 */
.iv-defaults-head{display:inline-flex;flex:0 0 auto;align-items:center;gap:var(--iv-sp-2);
  padding-right:var(--iv-sp-5);border-right:1px solid var(--iv-line-2);white-space:nowrap}
.iv-defaults-head .iv-ico{color:var(--iv-acc-text)}
.iv-defaults-title{font-size:var(--iv-fs-meta);font-weight:var(--iv-fw-medium);color:var(--iv-tx);letter-spacing:.02em}
.iv-defaults-hint{color:var(--iv-tx3)}
/* 参数按「图像 / 视频 / 文本」分组，与编辑器弹层同构；组之间是间距，组内才用细分隔线。 */
.iv-defaults-body{display:flex;flex:1 1 420px;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-1) var(--iv-sp-5);min-width:0}
.iv-def-group{display:inline-flex;align-items:center;gap:var(--iv-sp-3);min-width:0}
.iv-def-group-label{flex:none;padding:1px 7px;border:1px solid var(--iv-line-2);border-radius:var(--iv-r-pill);
  background:var(--iv-panel-3);color:var(--iv-tx3);font-size:var(--iv-fs-micro);
  font-weight:var(--iv-fw-medium);line-height:14px;white-space:nowrap}
.iv-def-group-items{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-1) var(--iv-sp-3);min-width:0}
/* 两个入口（设置 / 模型详情）作为一个整体靠右，不再靠单个按钮的 marginLeft 把中间撑空。
   28px 高 + 12px 内边距：这两个是参数条上唯一的可点区域，24px 时点击目标偏小、
   和左边的只读文字几乎一样高，看不出可以点。 */
.iv-defaults-actions{display:inline-flex;flex:0 0 auto;align-items:center;gap:var(--iv-sp-2);margin-left:auto}
.iv-defaults-actions .iv-btn{height:28px;padding:0 12px;font-size:var(--iv-fs-body);gap:var(--iv-sp-2)}
.iv-defaults-actions .iv-btn--ghost{color:var(--iv-tx2)}
.iv-def{display:inline-flex;align-items:baseline;gap:var(--iv-sp-2);white-space:nowrap}
.iv-def i{font-style:normal;color:var(--iv-tx3)}
/* 参数值可能很长（服务商 / 模型名）：超长时省略，不把参数条顶出视口 */
.iv-def b{display:inline-block;max-width:220px;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom;
  font-weight:var(--iv-fw-medium);color:var(--iv-tx);font-variant-numeric:tabular-nums}
.iv-row{flex-wrap:wrap}
.iv-row-detail{order:9;flex-basis:100%;margin-top:var(--iv-sp-1)}
/* 生成动作行：每页只有一个主按钮并占满整行；生成中就地变「取消生成」 */
.iv-gen-actions{display:flex;gap:var(--iv-sp-4);min-width:0}
.iv-gen-btn{flex:1 1 0;min-width:0;justify-content:center}
/* F9：按钮为什么点不动。灰字说明，不抢主按钮的视觉；有原因才渲染这一行。 */
.iv-gen-block{display:flex;align-items:center;gap:var(--iv-sp-2);margin:0;padding:var(--iv-sp-2) 0 0;
  color:var(--iv-tx3);font-size:var(--iv-fs-micro);line-height:1.4;word-break:break-word}
.iv-gen-block .iv-ico{flex:none}
/* 导演2：连续性检查提示（建议态）——低调警示色，明确「不阻断」 */
.iv-continuity-hint{display:flex;flex-direction:column;gap:var(--iv-sp-1);margin:0 0 var(--iv-sp-2);padding:7px 10px;
  border:1px solid color-mix(in srgb,var(--iv-warn,var(--iv-danger)) 35%,transparent);border-radius:var(--iv-r);
  background:color-mix(in srgb,var(--iv-warn,var(--iv-danger)) 6%,transparent);
  font-size:var(--iv-fs-micro);line-height:1.5;color:var(--iv-tx2)}
.iv-continuity-head{color:var(--iv-warn-text,var(--iv-danger-text));font-weight:var(--iv-fw-medium)}
.iv-continuity-issue{color:var(--iv-tx)}
.iv-continuity-remind{color:var(--iv-tx3)}
/* 参考图 chip 的"缩略图 + 文件名"预览按钮：名字本身认不出图，点一下就能看 */
.iv-ref-open{display:inline-flex;align-items:center;gap:var(--iv-sp-2);min-width:0;max-width:220px;
  padding:1px 4px;border:1px solid transparent;border-radius:var(--iv-r-sm);background:transparent;
  color:var(--iv-tx);font:inherit;cursor:pointer}
.iv-ref-open:hover{border-color:var(--iv-line-2);background:var(--iv-panel-3)}
.iv-storage{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2) var(--iv-sp-3);min-width:0}
.iv-ref-thumb-btn{display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid var(--iv-line-2);
  border-radius:var(--iv-r-xs);background:var(--iv-monitor);cursor:pointer;flex:none}
.iv-ref-thumb{width:22px;height:16px;object-fit:contain;border-radius:var(--iv-r-xs);display:block;background:var(--iv-monitor)}
.iv-ref-thumb-btn:hover{border-color:var(--iv-acc)}
/* 来源徽章只剩「已覆盖」一档（临时改过、重启回退），所以只有强调色这一种形态；
   底色的中性样式留着给其它 data-default-source-label 取值兜底，不至于没样式。 */
.iv-def-src{font-style:normal;font-size:var(--iv-fs-micro);line-height:14px;padding:0 6px;border-radius:var(--iv-r-pill);
  border:1px solid transparent;background:color-mix(in srgb,var(--iv-tx) 5%,transparent);
  color:var(--iv-tx3);white-space:nowrap}
.iv-def[data-default-source=override] .iv-row{flex-wrap:wrap}
.iv-def[data-default-source=override] .iv-def-src{color:var(--iv-acc-text);border-color:color-mix(in srgb,var(--iv-acc) 40%,transparent);background:var(--iv-acc-soft)}
.iv-def+.iv-def::before{content:"";width:1px;height:10px;background:var(--iv-line-2);margin-right:2px;align-self:center}
/* 中等宽度：标题与两个入口占首行，参数整组落到第二行，避免组内被拆散后东一块西一块。 */
@container iv-defaults (max-width:1180px){
  .iv-defaults-hint{display:none}
  .iv-defaults-head{order:0;border-right:0;padding-right:0}
  .iv-defaults-actions{order:1}
  .iv-defaults-body{order:2;flex-basis:100%}
}
/* 窄栏：每组改为「组名一行、参数一行」，组名不再和值挤成一串。 */
@container iv-defaults (max-width:700px){
  .iv-def-group{align-items:flex-start;flex-direction:column;gap:var(--iv-sp-1)}
  .iv-def-group-items{gap:var(--iv-sp-1) var(--iv-sp-3)}
}
/* 触发按钮本身不建定位上下文：弹层挂到摘要条上，位置只跟栏宽有关 */
.iv-pop{display:inline-flex}
.iv-pop-panel{position:absolute;top:calc(100% + 6px);right:0;left:auto;z-index:var(--iv-z-overlay);
  width:min(560px,100%);max-height:min(64vh,440px);overflow:auto;scrollbar-gutter:stable;overscroll-behavior:contain;padding:0;
  scroll-padding:8px 0 54px;
  border-radius:var(--iv-r-xl);border:1px solid var(--iv-line-2);background:var(--iv-surface);
  box-shadow:var(--iv-shadow-3)}
/* 弹层头部：标题 + 一行说明，给对话框一个明确的"这是什么" */
.iv-pop-head{display:flex;align-items:flex-start;gap:var(--iv-sp-4);padding:9px 14px 8px;
  border-bottom:1px solid var(--iv-line);background:color-mix(in srgb,var(--iv-surface) 94%,var(--iv-tx));
  border-radius:var(--iv-r-xl) var(--iv-r-xl) 0 0;position:sticky;top:0;z-index:var(--iv-z-sticky)}
.iv-pop-head .iv-ico{color:var(--iv-acc-text);margin-top:1px}
.iv-pop-head-txt{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0}
.iv-pop-head-title{font-size:var(--iv-fs-lead);font-weight:var(--iv-fw-medium);color:var(--iv-tx);line-height:1.35}
.iv-pop-head-sub{font-size:var(--iv-fs-meta);color:var(--iv-tx3);line-height:1.45}
/* 分组：媒体类型 / 图像 / 视频，每组一个微型标题 + 两列表单（窄栏自动落成一列） */
.iv-pop-group{padding:8px 14px 9px}
.iv-pop-group+.iv-pop-group{border-top:1px solid var(--iv-line)}
.iv-pop-group-title{display:block;margin-bottom:7px}
.iv-pop-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--iv-sp-4) var(--iv-sp-6)}
/* 只有一个字段的分组（如"媒体类型"）不占半栏留白，整行铺满，读起来才像一段设置 */
.iv-pop-grid:not(:has(>label+label)){grid-template-columns:minmax(0,1fr)}
.iv-pop-grid label{display:flex;flex-direction:column;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);color:var(--iv-tx3);min-width:0}
.iv-pop-grid label>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.iv-pop-grid .iv-select{width:100%;min-width:0;height:24px;font-size:var(--iv-fs-body);background:var(--iv-surface)}
/* 水印组：文字输入与下拉同宽同高；复选框贴行首，避免被 flex 列拉伸成一整条 */
.iv-pop-grid .iv-input{width:100%;min-width:0;height:24px;font-size:var(--iv-fs-body);background:var(--iv-surface)}
.iv-pop-grid input[type="checkbox"]{width:16px;height:16px;accent-color:var(--iv-acc);margin:4px 0 0}
/* 底部动作区：提示在左、按钮在右；吸底且不透明，滚动时字段不会从按钮缝里透出来 */
.iv-pop-foot{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-4);padding:8px 14px;
  border-top:1px solid var(--iv-line);background:color-mix(in srgb,var(--iv-surface) 94%,var(--iv-tx));
  border-radius:0 0 var(--iv-r-xl) var(--iv-r-xl);position:sticky;bottom:0;z-index:var(--iv-z-sticky)}
.iv-pop-foot .iv-meta{margin-right:auto;font-size:var(--iv-fs-meta);line-height:1.4;max-width:240px}
.iv-pop-foot .iv-btn{height:26px;padding:0 13px;font-size:var(--iv-fs-body)}
/* 栏宽不足 360px 时两列会挤成"标签一列、控件一列"的错位错觉，直接落成一列 */
@container iv-defaults (max-width:360px){.iv-pop-grid{grid-template-columns:minmax(0,1fr)}}

/* ============ 面板 ============ */
.iv-page{display:flex;flex-direction:column;gap:var(--iv-sp-5);padding:10px;flex:none}
/* 停靠区顺序按「用户动线」排：先选料（资源）→ 看效果（预览）→ 素材库 → 交付（导出历史）→ 任务 → 发布（最后）；
   用 order 排而不是搬 JSX：大块 JSX 移动易错，且面板内容与顺序无关。 */
.iv-dock > [data-dock-order="0"]{order:0}
.iv-dock > [data-dock-order="2"]{order:2}
.iv-dock > [data-dock-order="3"]{order:3}
.iv-dock > [data-dock-order="4"]{order:4}
.iv-dock > [data-dock-order="5"]{order:5}
.iv-dock > [data-dock-order="6"]{order:6}
.iv-dock > [data-dock-order="7"]{order:7}
.iv-dock > [data-dock-order="8"]{order:8}
.iv-dock > [data-dock-order="9"]{order:9}
.iv-dock > [data-dock-order="10"]{order:10}
.iv-dock > [data-dock-order="11"]{order:11}
/* P2-5.1a / P2-5.6 发布工作台：置顶主操作卡 + 分段卡片 + 顶部 tab 双栏，全部走令牌 */
.iv-desk{display:flex;flex-direction:column;gap:var(--iv-sp-5);min-width:0}
.iv-desk-hero{display:flex;flex-direction:column;gap:var(--iv-sp-3);padding:var(--iv-sp-5);
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-lg);background:var(--iv-panel-2)}
.iv-pane[data-publish-tab="true"] .iv-desk-hero{position:sticky;top:0;z-index:var(--iv-z-sticky);background:var(--iv-surface)}
.iv-desk-hero-head,.iv-desk-hero-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--iv-sp-3)}
.iv-desk-hero-head{align-items:flex-start}
/* 标题由面板头承担，hero 头部只留状态徽章并右对齐 */
.iv-desk-hero-head>:only-child{margin-left:auto}
.iv-desk-hero-title{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0}
.iv-desk-hero-title h4{margin:0;font-size:var(--iv-fs-lead);font-weight:var(--iv-fw-bold);color:var(--iv-tx)}
.iv-desk-hero-title p{margin:0;font-size:var(--iv-fs-meta);color:var(--iv-tx3)}
.iv-desk-hero-meta,.iv-desk-hero-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
.iv-desk-hero-actions{margin-left:auto}
.iv-desk-hero-dedupe{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2);padding:var(--iv-sp-2) var(--iv-sp-3);
  border:1px solid var(--iv-warn);border-radius:var(--iv-r-sm);background:var(--iv-warn-soft);color:var(--iv-warn-text)}
.iv-desk-hero-login-tip{margin:0;font-size:var(--iv-fs-meta);color:var(--iv-tx3)}
.iv-chip--action,.iv-desk-status--action{cursor:pointer;font:inherit}
.iv-chip--action:hover{border-color:var(--iv-warn)}
.iv-desk-status--action:hover{border-color:var(--iv-acc)}
.iv-desk-hero-attention-list{display:flex;flex-direction:column;gap:var(--iv-sp-1);margin:0;padding:var(--iv-sp-2) var(--iv-sp-3);
  border:1px solid var(--iv-warn);border-radius:var(--iv-r-sm);background:var(--iv-warn-soft);color:var(--iv-warn-text);
  font-size:var(--iv-fs-meta);list-style:none}
.iv-desk-hero-attention-list li{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--iv-sp-2)}
.iv-desk-compliance{display:flex;flex-direction:column;gap:var(--iv-sp-2)}
.iv-pane[data-publish-tab="true"] .iv-desk-hero[data-publish-hero-expanded="true"]{position:static}
.iv-desk-one-click-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--iv-sp-2)}
.iv-desk-one-click-head p{margin:0}
.iv-desk-one-click-steps{max-height:148px;overflow-y:auto}
.iv-desk-status{display:inline-flex;align-items:center;gap:var(--iv-sp-2);flex:none;padding:var(--iv-sp-2) var(--iv-sp-3);
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-pill);background:var(--iv-panel);
  font-size:var(--iv-fs-body);font-weight:var(--iv-fw-bold);color:var(--iv-tx2)}
.iv-desk-status[data-publish-hero-status="ready"]{color:var(--iv-ok-text);border-color:var(--iv-ok);background:var(--iv-ok-soft)}
.iv-desk-status[data-publish-hero-status="blocked"]{color:var(--iv-danger-text);border-color:var(--iv-danger);background:var(--iv-danger-soft)}
.iv-desk-grid,.iv-desk-main,.iv-desk-side{display:flex;flex-direction:column;gap:var(--iv-sp-5);min-width:0}
.iv-desk-side{gap:var(--iv-sp-4)}
.iv-pane[data-publish-tab="true"] .iv-desk-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);align-items:start}
.iv-pane[data-publish-tab="true"] .iv-desk{max-width:1180px}
.iv-desk-section,.iv-desk-group{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-width:0;
  padding:var(--iv-sp-4);border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2)}
.iv-desk-group--quiet{border-style:dashed;background:var(--iv-panel)}
.iv-desk-main>.iv-desk-title{order:-3}
.iv-desk-main>[data-publish-group="platform"]{order:-2}
.iv-desk-main>[data-publish-group="targets"]{order:-1}
.iv-desk-title{display:flex;align-items:center;justify-content:space-between;gap:var(--iv-sp-3);margin:0;
  font-size:var(--iv-fs-title);font-weight:var(--iv-fw-bold);color:var(--iv-tx)}
.iv-desk-title-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
/* 仅发布记录模式下标题已由折叠头承担，操作条右对齐保持 header 视觉 */
.iv-desk[data-publish-records-only="true"] [data-publish-section="records"] .iv-desk-title-actions{margin-left:auto}
.iv-desk-group-title{margin:0;font-size:var(--iv-fs-body);font-weight:var(--iv-fw-bold);color:var(--iv-tx2)}
.iv-desk .iv-field-label{display:inline-flex;align-items:center;gap:var(--iv-sp-2);color:var(--iv-tx2)}
.iv-desk .iv-field-note{font-size:var(--iv-fs-micro);font-style:normal;font-family:var(--iv-mono);color:var(--iv-tx3);
  padding:0 var(--iv-sp-2);border-radius:var(--iv-r-xs);background:var(--iv-panel)}
.iv-desk .iv-field-note--warn{color:var(--iv-danger-text);background:var(--iv-danger-soft)}
.iv-desk-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3)}
.iv-desk-exits{gap:var(--iv-sp-2) var(--iv-sp-4)}
.iv-check--off{opacity:.55}
/* 发布工作台的勾选项含长说明，覆盖全局 .iv-check 的 nowrap 以免撑破双栏卡片 */
.iv-desk .iv-check{display:flex;align-items:flex-start;min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}
.iv-desk .iv-check input{flex:none;margin-top:2px}
/* 发布字段沿用导出条的 class，但这里是纵向 flex 卡片；现代主题的 flex:1 1 200px/100%
   在纵轴会变成每个字段至少 200px 高，恢复自然高度 */
.iv .iv-desk .iv-publish-field,.iv .iv-desk .iv-publish-files,.iv .iv-desk .iv-publish-slices{flex:none;min-width:0}
.iv-desk-cover{display:flex;flex-direction:column;gap:var(--iv-sp-3)}
.iv-desk-cover-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--iv-sp-2)}
.iv-desk-cover-item{display:flex;flex-direction:column;align-items:center;gap:var(--iv-sp-1);padding:var(--iv-sp-1);
  border:1px solid var(--iv-line);border-radius:var(--iv-r-sm);background:var(--iv-panel);cursor:pointer;min-width:0}
.iv-desk-cover-item--active{border-color:var(--iv-ok);box-shadow:0 0 0 1px var(--iv-ok)}
.iv-desk-cover-item img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:var(--iv-r-xs);display:block}
.iv-desk-cover-item i{font-size:var(--iv-fs-micro);font-style:normal;color:var(--iv-tx3)}
.iv-desk-crop{display:flex;align-items:center;gap:var(--iv-sp-3)}
.iv-desk-crop-frame{flex:none;width:34px;height:46px;border:1px dashed var(--iv-ok);border-radius:var(--iv-r-xs);
  background:color-mix(in srgb,var(--iv-ok) 10%,transparent)}
.iv-desk-fields,.iv-desk-checks,.iv-desk-steps,.iv-desk-records{display:flex;flex-direction:column;gap:var(--iv-sp-2);
  margin:0;padding:0;list-style:none;min-width:0}
.iv-desk-fields li,.iv-desk-checks li,.iv-desk-steps li,.iv-desk-records li{
  display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
.iv-desk-checks li i,.iv-desk-records li p,.iv-desk-steps li i[data-publish-step-error]{width:100%}
.iv-desk-checks li{padding:var(--iv-sp-2) var(--iv-sp-3);border:1px solid var(--iv-line);
  border-left:2px solid var(--iv-acc);border-radius:var(--iv-r-sm);background:var(--iv-panel)}
.iv-desk-checks li[data-publish-check-tier="blocked"]{border-left-color:var(--iv-danger);background:var(--iv-danger-soft)}
.iv-desk-checks li[data-publish-check-tier="limit"],
.iv-desk-checks li[data-publish-check-tier="review-gate"]{border-left-color:var(--iv-warn);background:var(--iv-warn-soft)}
.iv-desk-checks b{color:var(--iv-acc-text)}
.iv-desk-checks li[data-publish-check-tier="blocked"] b{color:var(--iv-danger-text)}
.iv-desk-checks li[data-publish-check-tier="limit"] b,
.iv-desk-checks li[data-publish-check-tier="review-gate"] b{color:var(--iv-warn-text)}
.iv-desk-guide{white-space:pre-wrap;word-break:break-word}
.iv-desk-targets,.iv-desk-target-edit,.iv-desk-batch{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0}
.iv-desk-targets .iv-desk-row{flex-wrap:wrap;gap:var(--iv-sp-1) var(--iv-sp-2)}
.iv-desk-target-chip{display:inline-flex;align-items:center;gap:var(--iv-sp-1)}
.iv-desk-target-edit{padding:var(--iv-sp-2);border:1px solid var(--iv-line);border-radius:var(--iv-r-sm);background:var(--iv-panel)}
.iv-desk-batch{list-style:none;margin:0;padding:0}
.iv-desk-batch>li{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2);padding:var(--iv-sp-2);
  border:1px solid var(--iv-line);border-radius:var(--iv-r-sm)}
.iv-desk-batch>li b{font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-desk-batch>li[data-publish-batch-status="failed"] b{color:var(--iv-danger-text)}
.iv-desk-batch>li[data-publish-batch-status="succeeded"] b{color:var(--iv-ok-text)}
.iv-desk-batch .iv-desk-steps{width:100%}
.iv-desk-step-status{font-weight:var(--iv-fw-medium)}
.iv-desk-records li{padding:var(--iv-sp-3);border:1px solid var(--iv-line);
  border-left:2px solid var(--iv-line-2);border-radius:var(--iv-r-sm);background:var(--iv-panel)}
.iv-desk-records li[data-publish-record-status="failed"]{border-left-color:var(--iv-danger)}
.iv-desk-records li[data-publish-record-status="partial"]{border-left-color:var(--iv-warn)}
.iv-desk-records li[data-publish-record-status="succeeded"]{border-left-color:var(--iv-ok)}
.iv-desk-record-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2) var(--iv-sp-3);width:100%}
.iv-desk-record-meta b{color:var(--iv-tx);font-weight:var(--iv-fw-bold)}
.iv-desk-record-meta i{font-style:normal;color:var(--iv-tx3)}
.iv-desk-record-actions{display:flex;flex-wrap:wrap;gap:var(--iv-sp-2)}
@container iv-panel (max-width:1040px){
  .iv-pane[data-publish-tab="true"] .iv-desk-grid{grid-template-columns:minmax(0,1fr)}
  .iv-pane[data-publish-tab="true"] .iv-desk-hero{position:static}
}
.iv-pane{display:flex;flex-direction:column;gap:var(--iv-sp-4);min-width:0;border:1px solid var(--iv-line);
  border-radius:var(--iv-r-lg);background:var(--iv-panel);padding:var(--iv-sp-4) var(--iv-sp-5);scroll-margin:var(--iv-sp-5)}
/* 工作流画布独占主栏剩余高度，画布本身再在其中弹性拉伸 */
.iv-page:has(> .iv-pane--canvas){flex:1;min-height:0}
.iv-pane--canvas{flex:1;min-height:clamp(480px,calc(100vh - 200px),980px)}
/* 左栏快捷入口点击后的确认高亮：一次性脉冲，避免"点了没反应"的错觉 */
.iv-pane--flash{animation:iv-pane-flash 1.5s ease-out}
@keyframes iv-pane-flash{
  0%{border-color:var(--iv-acc);background:var(--iv-acc-soft);box-shadow:0 0 0 3px color-mix(in srgb,var(--iv-acc) 18%,transparent)}
  100%{border-color:var(--iv-line);background:var(--iv-panel);box-shadow:0 0 0 0 transparent}
}
@media (prefers-reduced-motion:reduce){.iv-pane--flash{animation:none;border-color:var(--iv-acc)}}
.iv-pane-head{display:flex;align-items:center;gap:var(--iv-sp-4);flex-wrap:wrap}
/* 整条标题行都可展开/闭合（动作区按自身控件语义响应）：连空白处也响应，扩大点击目标 */
.iv-pane-head[data-pane-fold-head="true"]{cursor:pointer}
.iv-pane-tile{width:22px;height:22px;border-radius:var(--iv-r);display:grid;place-items:center;flex:none;
  color:var(--iv-acc-text);background:var(--iv-acc-soft);border:1px solid color-mix(in srgb,var(--iv-acc) 24%,transparent)}
.iv-pane-title{margin:0;display:inline-flex;align-items:center;font-size:var(--iv-fs-title);font-weight:var(--iv-fw-medium);letter-spacing:.01em}
/* 标题本身就是折叠按钮：点模块名（连图标）也能展开/收起，不必只瞄那个小箭头 */
.iv-pane-toggle{display:inline-flex;align-items:center;gap:var(--iv-sp-4);margin:0;padding:0;border:0;
  background:transparent;color:inherit;font:inherit;letter-spacing:inherit;cursor:pointer;text-align:left;min-width:0}
.iv-pane-toggle:hover{color:var(--iv-acc-text)}
.iv-pane-toggle:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px;border-radius:var(--iv-r-xs)}
/* 次要停靠面板降权：底色退到 surface、边框减淡（保留边界，不做无框） */
.iv-pane--quiet{background:var(--iv-surface);border-color:color-mix(in srgb,var(--iv-line) 55%,transparent)}
.iv-pane-actions{margin-left:auto;display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
/* 贴在标题右侧的动作组（页签导航之类）：不吃 auto 外边距，跟着标题一起靠左。 */
.iv-pane-actions--lead{margin-left:0}
/* 子区块：pane 内的一层分组（介于 pane 与卡片之间）。
   原先 7 个区块各自写一套容器（padding 7/8 不一、底色在 panel 与 surface 之间摇摆），
   现在共享同一组声明；新代码直接写 iv-sub，旧类名保留以免打断既有 JSX。
   注意：整张样式表是模板字符串，注释里不能出现反引号。 */
.iv-sub,.iv-fusion,.iv-prompt-studio,.iv-storyboard,.iv-compose-params,.iv-pipeline-pick{
  display:flex;flex-direction:column;gap:var(--iv-sp-3);padding:var(--iv-sp-4);
  border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-surface);min-width:0}
.iv-sub-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;min-width:0}
/* 子区块标题：比 pane 标题小一档、全大写、字母放开——靠"形"而不是字号拉开层级 */
.iv-sub-title{display:inline-flex;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);
  font-weight:var(--iv-fw-bold);letter-spacing:.08em;color:var(--iv-tx3);text-transform:uppercase;white-space:nowrap}
.iv-sub-title .iv-ico{color:var(--iv-tx3)}
.iv-sub-actions{margin-left:auto;display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
/* 卡片：pane 内的主内容卡（无边框、无底色，用于快速创作主流程与配音卡）。
   此前 .iv-card / .iv-card-head / .iv-card-body 三个类名在样式表里**根本没有定义**，
   而图标是 display:block —— 结果是 head 里的图标独占一行、标题与徽章掉到第二行。 */
.iv-card{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-width:0}
.iv-card-head{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;min-width:0}
.iv-card-head--button{width:100%;padding:6px 8px;border:1px solid var(--iv-line-2);border-radius:var(--iv-r-sm);
  background:var(--iv-panel);cursor:pointer;text-align:left}
.iv-card-head--button:hover{border-color:var(--iv-accent);background:color-mix(in srgb,var(--iv-accent) 6%,var(--iv-panel))}
.iv-card-head--button .iv-module-toggle{margin-left:auto}
.iv-card-head strong{font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium)}
/* 素材提取：四种类型并排切换；窄面板允许折行，但每个按钮保持可点尺寸 */
.iv-extract-kind-picker{gap:var(--iv-sp-2);flex-wrap:wrap}
/* 轨迹关键帧：一行帧号 + 四个数值输入 + 删除，窄屏可折行 */
.iv-motion-frames{display:flex;flex-direction:column;gap:var(--iv-sp-2)}
.iv-motion-frame{gap:var(--iv-sp-2);flex-wrap:wrap;align-items:flex-end}
.iv-motion-frame .iv-sb-field{flex:1 1 84px;min-width:72px}
.iv-card-body,.iv-card-note{min-width:0}
.iv-pane img,.iv-pane video{width:100%;border-radius:var(--iv-r-sm);display:block;background:var(--iv-monitor)}
/* 素材列表缩略图：图片与视频首帧统一成 72×48 的小图，压过上面 .iv-pane img 的满宽规则 */
.iv-pane .iv-asset-thumb{position:relative;flex:none;display:block;width:72px;height:48px;overflow:hidden;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-monitor);line-height:0}
.iv-pane .iv-asset-thumb img,.iv-pane .iv-asset-thumb video{width:100%;height:100%;object-fit:contain;
  display:block;border-radius:0}
.iv-asset-thumb-badge{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:grid;place-items:center;
  width:22px;height:22px;padding:2px 0 0;border:0;border-radius:50%;color:#fff;cursor:pointer;
  background:color-mix(in srgb,#000 58%,transparent);
  box-shadow:0 0 0 1px color-mix(in srgb,#fff 72%,transparent),0 1px 4px color-mix(in srgb,#000 45%,transparent)}
.iv-asset-thumb-badge:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px}
/* F12：音频素材没有画面，缩略图位改成音符底纹，列表高度与图片/视频一致 */
.iv-pane .iv-asset-thumb--audio{display:grid;place-items:center;color:var(--iv-tx2);
  background:linear-gradient(180deg,var(--iv-panel-3),var(--iv-monitor))}
/* 预览面板里的音频：图标 + 文件名 + 原生播放器，竖排居中 */
.iv-preview-audio{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--iv-sp-3);
  width:100%;height:100%;padding:16px 12px;text-align:center}
.iv-preview-audio-tile{display:grid;place-items:center;width:44px;height:44px;flex:none;border-radius:50%;
  color:var(--iv-acc-text);background:color-mix(in srgb,var(--iv-acc) 12%,transparent);
  border:1px solid color-mix(in srgb,var(--iv-acc) 30%,transparent)}
.iv-preview-audio audio{width:100%;max-width:360px}
.iv-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
.iv-count{margin-left:auto;font-size:var(--iv-fs-meta);color:var(--iv-tx3);font-variant-numeric:tabular-nums;white-space:nowrap}
.iv-progress{height:3px;border-radius:var(--iv-r-xs);background:var(--iv-panel-3);overflow:hidden;min-width:70px;flex:1}
.iv-progress>i{display:block;height:100%;border-radius:var(--iv-r-xs);background:var(--iv-acc);transition:width var(--iv-dur-3) ease}
/* F3：生成没有百分比——不定进度条（色带往返），配"生成中 · 12s"文案 */
.iv-progress--run>i{width:38%;animation:iv-progress-run 1.15s ease-in-out infinite}
@keyframes iv-progress-run{0%{margin-left:-38%}100%{margin-left:100%}}
/* 方案 C：一键发布有阶段百分比，但长等待时保留流动高光表示仍在运行 */
.iv-progress--live>i{background-image:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);background-size:200% 100%;animation:iv-progress-shimmer 1.2s linear infinite}
@keyframes iv-progress-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
.iv-add-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
.iv-add-row .iv-select{flex:1;min-width:110px}

/* ============ G2 物料库分栏 ============ */
.iv-tabs{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
/* white-space:nowrap —— tab 是胶囊按钮，文字一旦折行会顶出固定高度、图标与文字错位
   （2026-11-27「剧本分镜 / 素材提取」被挤成两行）。宁可让整组换行，也不让标签内部折行。 */
.iv-tab{display:inline-flex;align-items:center;gap:var(--iv-sp-2);height:22px;padding:0 9px;border-radius:var(--iv-r);
  white-space:nowrap;
  border:1px solid var(--iv-line-2);background:var(--iv-panel-2);color:var(--iv-tx2);font-size:var(--iv-fs-meta);cursor:pointer}
.iv-tab:hover{color:var(--iv-tx);border-color:color-mix(in srgb,currentColor 35%,transparent)}
.iv-tab .iv-ico{color:var(--iv-tx3)}
.iv-tab.on{color:var(--iv-acc-text);border-color:color-mix(in srgb,var(--iv-acc) 45%,transparent);background:var(--iv-acc-soft)}
.iv-tab.on .iv-ico{color:var(--iv-acc-text)}
.iv-tabs .iv-select{width:auto;min-width:64px}

/* ============ 列表 ============ */
.iv-list{display:flex;flex-direction:column;gap:var(--iv-sp-1);overflow:auto;scrollbar-gutter:stable;min-height:0}
.iv-row{display:flex;align-items:center;gap:var(--iv-sp-4);padding:5px 6px;border-radius:var(--iv-r);
  border:1px solid transparent;font-size:var(--iv-fs-title);cursor:pointer;transition:background var(--iv-dur-1) ease}
.iv-row:hover{background:var(--iv-panel-2)}
.iv-row[data-active=true]{background:var(--iv-acc-soft);border-color:color-mix(in srgb,var(--iv-acc) 30%,transparent)}
.iv-row-main{flex:1;min-width:0;display:flex;align-items:center;gap:var(--iv-sp-3)}
.iv-row-btn{flex:1;min-width:0;display:flex;align-items:center;gap:var(--iv-sp-3);border:0;background:transparent;
  color:inherit;font:inherit;font-size:var(--iv-fs-body);text-align:left;cursor:pointer;padding:0}
.iv-row-btn:disabled{cursor:default}
.iv-row-actions{display:flex;align-items:center;gap:var(--iv-sp-2);flex:none}
.iv-tile{width:22px;height:22px;border-radius:var(--iv-r);display:grid;place-items:center;flex:none;
  border:1px solid var(--iv-line);background:var(--iv-panel-2);color:var(--iv-tx2)}
.iv-tile--video{color:var(--iv-ok-text);border-color:color-mix(in srgb,var(--iv-ok) 30%,transparent);background:var(--iv-ok-soft)}
/* 缩略图一律 contain：缩略图的职责是「认得出是哪一张」，cover 会把竖屏产物裁成一条横带。
   只有时间轴的胶片条（.iv-clip-thumb）继续用 cover——那条是铺满整段剪辑宽度的装饰条。 */
.iv-thumb{width:64px;height:44px;border-radius:var(--iv-r-xs);object-fit:contain;flex:none;background:var(--iv-monitor);
  border:1px solid var(--iv-line-2)}
/* 上面 .iv-pane img,video 的满宽规则是给整幅预览用的，会连列表缩略图一起拉满宽：
   .iv-thumb 只有单类选择器，压不过它，于是竖屏产物被压成一条 44px 高的横带（只剩上半截）。
   这里用 img/video + 类名提高优先级，把缩略图钉回 64×44。 */
.iv-pane img.iv-thumb,.iv-pane video.iv-thumb{width:64px;height:44px;object-fit:contain;border-radius:var(--iv-r-xs)}
/* 任务卡（B-12）：一行里塞了缩略图 + 状态摘要 + 最多 4 个动作按钮，46px 轨头那样的窄面板
   放不下。让动作区独占一行并允许内部折行，按钮才不会被面板右边缘裁掉。 */
/* 产物多是竖屏（9:16 / 3:4），64×44 的横向框配 cover 只会露出中间一条，所以任务卡改用
   正方形框 + contain：整帧可见，代价是两侧留底色——比"只能看上半截"有用。 */
.iv-row[data-task-card] .iv-thumb{width:56px;height:56px;object-fit:contain}
.iv-row[data-task-card] .iv-row-btn{flex:1 1 120px}
.iv-row[data-task-card] .iv-row-actions{flex:1 1 100%;flex-wrap:wrap;justify-content:flex-end}
.iv-empty{display:flex;flex-direction:column;align-items:center;gap:var(--iv-sp-3);padding:18px 10px;text-align:center;
  color:var(--iv-tx3);font-size:var(--iv-fs-body)}
.iv-empty-tile{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;
  background:var(--iv-panel-2);border:1px solid var(--iv-line);color:var(--iv-tx3)}
.iv-empty strong{color:var(--iv-tx2);font-size:var(--iv-fs-lead);font-weight:var(--iv-fw-medium)}
/* 面板状态块（R6-3b）：加载骨架 / 错误告警 / 刷新中。
   这些形态只在这里定义一次，避免每个面板自己拼一套空态与错误样式。 */
.iv-skel{display:flex;flex-direction:column;gap:var(--iv-sp-2)}
.iv-skel i{display:block;height:10px;border-radius:var(--iv-r-xs);background:var(--iv-panel-3);
  animation:iv-skel-pulse 1.2s ease-in-out infinite}
.iv-skel i:nth-child(2){width:82%}
.iv-skel i:nth-child(3){width:64%}
@keyframes iv-skel-pulse{0%,100%{opacity:.55}50%{opacity:1}}
.iv-alert{display:flex;align-items:flex-start;gap:var(--iv-sp-2);padding:var(--iv-sp-2) var(--iv-sp-3);
  border:1px solid color-mix(in srgb,var(--iv-danger) 35%,transparent);border-radius:var(--iv-r);
  background:var(--iv-danger-soft);color:var(--iv-danger-text);font-size:var(--iv-fs-meta)}
.iv-alert .iv-ico{margin-top:1px;flex:none}
.iv-alert-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:var(--iv-sp-1)}
.iv-alert-detail{font-size:var(--iv-fs-micro);color:var(--iv-tx3);word-break:break-all}
.iv-refreshing{height:2px;border-radius:var(--iv-r-xs);overflow:hidden;background:var(--iv-panel-3)}
.iv-refreshing>i{display:block;height:100%;width:38%;border-radius:var(--iv-r-xs);background:var(--iv-acc);
  animation:iv-progress-run 1.15s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){
  .iv-skel i{animation:none;opacity:.8}
  .iv-refreshing>i{animation:none;width:100%;opacity:.6}
}

/* ============ 快速生成面板 ============ */
.iv-model-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3) var(--iv-sp-5)}
/* 视频参数三项并排一行：默认跟随整体配置，可逐项重选；窄屏不换行，由下拉自身压缩 */
.iv-model-row--inline{flex-wrap:nowrap;gap:var(--iv-sp-3)}
.iv-model-row--inline>.iv-meta{flex:none;white-space:nowrap}
.iv-model-row--inline :is(.iv-select,.iv-model-pick){flex:1 1 auto;min-width:0}
.iv-model-pick{display:flex;align-items:center;gap:var(--iv-sp-3);min-width:0}
.iv-create .iv-notice{margin:0}
.iv-asset-search{min-width:120px;max-width:220px;flex:1}
/* T10 任务失败原文：等宽、可换行、限高（长报错不撑爆面板） */
.iv-task-error{margin:var(--iv-sp-3) 0 0;padding:var(--iv-sp-4);max-height:160px;overflow:auto;
  border-radius:var(--iv-r-sm);border:1px solid var(--iv-line);background:var(--iv-panel-2);
  font-family:var(--iv-mono);
  font-size:var(--iv-fs-meta);color:var(--iv-tx2);white-space:pre-wrap;word-break:break-word;flex-basis:100%}
.iv-preview-actions{display:flex;flex-wrap:wrap;gap:var(--iv-sp-3);margin-top:var(--iv-sp-4)}
.iv-failure-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3) var(--iv-sp-4);
  margin-top:var(--iv-sp-4);padding:var(--iv-sp-4) var(--iv-sp-5);border-radius:var(--iv-r);
  border:1px solid var(--iv-line);background:var(--iv-panel-2)}
.iv-failure-text{display:inline-flex;align-items:center;gap:var(--iv-sp-2);color:var(--iv-tx2)}
.iv-last-result{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-3) var(--iv-sp-5);
  padding:var(--iv-sp-5);border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2)}
.iv-last-result-label{font-weight:var(--iv-fw-medium)}
/* 结果卡缩略图本身是播放入口：图片/视频首帧/音频占位都点得，点一下送进预览自动播放 */
.iv-last-result-thumb{position:relative;display:grid;place-items:center;flex:none;padding:0;border:0;
  background:transparent;cursor:pointer;line-height:0;border-radius:var(--iv-r-sm)}
.iv-last-result-thumb:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px}
.iv-last-result-media{width:96px;height:96px;object-fit:contain;border-radius:var(--iv-r-sm);
  border:1px solid var(--iv-line);background:var(--iv-panel);flex:none}
.iv-last-result-thumb .iv-asset-thumb-badge{width:30px;height:30px}
.iv-last-result-thumb .iv-last-result-media{filter:brightness(.76)}
.iv-last-result-audio{display:grid;place-items:center;color:var(--iv-tx2)}
.iv-last-result-actions{display:flex;align-items:center;gap:var(--iv-sp-3);margin-left:auto}
.iv-model-pick-note{display:inline-flex;align-items:center;gap:var(--iv-sp-2);color:var(--iv-tx2);
  font-size:var(--iv-fs-meta);min-width:0}

/* 快速生成面板（原 iv-hero）。
   改名原因：hero 是网页设计术语（hero section = 首屏主视觉/门面区），暗示"展示性"；
   而这块装的是标题 + 三步说明 + 提示词 + 参考图 + 视频槽 + 参数 + 生成按钮，是**操作区**。
   叫 hero 会让读代码的人误以为是营销首屏，也会让文档写成"提示词 Hero"这种看不懂的名字。 */
.iv-modules{display:flex;flex-direction:column;gap:var(--iv-sp-6)}
/* 模块分区：**不套卡片**。整个页面本身已经是 .iv-pane（有边框+底色），再在里面叠卡片就是
   "盒子套盒子"，浅色主题下尤其沉。这里只做"分节"：分隔线 + 编号 + 标题，视觉上是一条条内容，
   而不是一块块砖。 */
.iv-module{display:flex;flex-direction:column;gap:var(--iv-sp-4);min-width:0;
  padding-top:var(--iv-sp-5);border-top:1px solid color-mix(in srgb,var(--iv-line) 75%,transparent)}
.iv-modules > .iv-module:first-child{padding-top:0;border-top:0}
/* 模块标题行整行可点：收起/展开不只靠右边那枚小按钮（用户 2026-11-05）
   —— 用 <button> 承载整行，所以要把按钮默认样式清干净，只保留布局 */
.iv-module-head{display:flex;align-items:flex-start;gap:var(--iv-sp-4);min-width:0;width:100%;
  padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.iv-module-head:hover .iv-module-title{color:var(--iv-acc-text)}
.iv-module-head:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px;border-radius:var(--iv-r-sm)}
.iv-module-n{flex:none;width:18px;height:18px;border-radius:var(--iv-r-pill);display:inline-flex;align-items:center;
  justify-content:center;font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);
  color:var(--iv-acc-text);background:var(--iv-acc-soft);margin-top:1px}
.iv-module-text{display:grid;gap:var(--iv-sp-1);min-width:0}
/* 模块内容容器：收起时用 hidden 属性整块隐藏（不是卸载，避免状态丢失）。
   **必须显式写 [hidden] 例外**：作者样式的 display:flex 会覆盖 UA 的
   [hidden]{display:none}，少了这条的话"收起"只是状态变了、内容照样铺在页面上
   （2026-11-05 真实缺陷：模块点"收起"没反应，就是少了这条 [hidden] 例外）。 */
.iv-module-body{display:flex;flex-direction:column;gap:var(--iv-sp-4);min-width:0}
.iv-module-body[hidden]{display:none}
/* 模块级收起/展开：贴在标题行最右（用户要求"对齐最右边"） */
.iv-module-toggle{margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:var(--iv-sp-2);
  padding:2px 8px;border:1px solid var(--iv-line);border-radius:var(--iv-r-pill);background:transparent;
  color:var(--iv-tx3);font:inherit;font-size:var(--iv-fs-meta);cursor:pointer}
.iv-module-toggle:hover{border-color:var(--iv-line-2);color:var(--iv-tx);background:var(--iv-panel-3)}
.iv-module-toggle .iv-ico{transition:transform .16s ease}
.iv-module-toggle[aria-expanded="false"] .iv-ico{transform:rotate(-90deg)}
.iv-module-title{margin:0;font-size:var(--iv-fs-title);font-weight:var(--iv-fw-medium);
  color:var(--iv-tx);line-height:1.35}
.iv-create{display:flex;flex-direction:column;gap:var(--iv-sp-6)}
.iv-create-head{display:flex;align-items:center;gap:var(--iv-sp-6)}
.iv-create-ico{width:36px;height:36px;border-radius:var(--iv-r-lg);display:grid;place-items:center;flex:none;
  color:var(--iv-acc-text);background:var(--iv-acc-soft);border:1px solid color-mix(in srgb,var(--iv-acc) 26%,transparent)}
.iv-create-title{font-size:var(--iv-fs-lead);font-weight:var(--iv-fw-medium);letter-spacing:.01em}
.iv-create-desc{font-size:var(--iv-fs-body);color:var(--iv-tx2);max-width:70ch}
/* W1：主创提示词是本工具的核心输入，不得被 .iv-input 的 height:23px 压成单行条 */
.iv-create textarea.iv-input{min-height:80px;height:auto;padding:var(--iv-sp-4) var(--iv-sp-5);font-size:var(--iv-fs-strong);line-height:1.55;resize:vertical}
.iv-create textarea.iv-input:focus{border-color:var(--iv-acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--iv-acc) 18%,transparent)}
.iv-steps{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
.iv-step{display:inline-flex;align-items:center;gap:var(--iv-sp-3);padding:2px 9px 2px 3px;border-radius:var(--iv-r-pill);
  border:1px solid var(--iv-line-2);background:var(--iv-panel-2);font-size:var(--iv-fs-meta);color:var(--iv-tx2);white-space:nowrap}
.iv-step-n{width:15px;height:15px;border-radius:50%;display:grid;place-items:center;flex:none;
  font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-bold);color:var(--iv-on-acc);background:var(--iv-acc)}
.iv-step-arrow{color:var(--iv-tx3);flex:none}
.iv-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--iv-sp-3)}
.iv-stat{border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2);padding:6px 9px}
.iv-stat b{display:block;font-size:var(--iv-fs-metric);font-weight:var(--iv-fw-medium);line-height:1.2;font-variant-numeric:tabular-nums}
.iv-stat span{font-size:var(--iv-fs-micro);letter-spacing:.06em;color:var(--iv-tx3)}

/* ============ F2 多参考图 chips ============ */
.iv-refs{display:grid;gap:var(--iv-sp-2)}
/* 生图 / 融合生图 / 生视频：每页只留一套输入与一个主按钮 */
.iv-create-panel{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-width:0}
.iv-ref-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--iv-sp-2) var(--iv-sp-4);min-width:0}
.iv-ref-head .iv-meta:first-child{color:var(--iv-tx2)}
.iv-ref-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2)}
/* 空参考图时的拖放入口：虚线盒告诉用户"这里能放东西" */
.iv-ref-drop{display:block;padding:var(--iv-sp-4);border:1px dashed var(--iv-line-2);border-radius:var(--iv-r);
  color:var(--iv-tx3);font-size:var(--iv-fs-meta);text-align:center}
/* 拖拽经过用 outline：不改变布局尺寸，避免 chip 跳动 */
.iv-refs[data-ref-dropzone=true]{outline:2px dashed var(--iv-acc);outline-offset:3px;border-radius:var(--iv-r)}
.iv-slot-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2) var(--iv-sp-3);min-width:0;
  padding:var(--iv-sp-2);border:1px solid transparent;border-radius:var(--iv-r)}
.iv-slot-row[data-slot-drop=true]{border-color:var(--iv-acc);background:var(--iv-acc-soft)}
/* 参考图 / 首末帧选择：锚在触发按钮上，列表行是"首图 + 名称" */
.iv-pick{position:relative;display:inline-flex;min-width:0}
.iv-pick .iv-pop-panel{width:min(380px,86vw);padding:8px}
.iv-ref-picker-name{flex:1;min-width:0}
/* 参考图 chip 横排换行；.iv-ref-list 在样式表后段用于纵向引用列表，这里不复用 */
.iv-ref-chips{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:var(--iv-sp-2)}
.iv-ref-list{display:flex;flex-wrap:wrap;gap:var(--iv-sp-2)}
.iv-ref-chip{display:inline-flex;align-items:center;gap:var(--iv-sp-2);height:22px;padding:0 3px 0 0;max-width:100%;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r);background:var(--iv-panel-2);font-size:var(--iv-fs-meta);cursor:grab}
.iv-ref-chip[data-ref-drop=true]{border-color:var(--iv-acc);background:var(--iv-acc-soft)}
.iv-ref-chip .iv-ellipsis{max-width:120px}
.iv-ref-role{font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);letter-spacing:.06em;color:var(--iv-tx3);text-transform:uppercase}
.iv-ref-chip .iv-btn{width:18px;height:18px;padding:0;border-color:transparent;background:transparent;color:var(--iv-tx3)}
.iv-ref-chip .iv-btn:hover:not(:disabled){color:var(--iv-tx);background:var(--iv-panel-3)}

/* ============ F3 生成进度 ============ */
.iv-genprog{display:flex;align-items:center;gap:var(--iv-sp-4);flex-wrap:wrap}

/* ============ G4 视频槽（尾帧/参考视频/真人） ============ */
.iv-vslots{display:grid;gap:var(--iv-sp-2);padding:7px 9px;border:1px dashed var(--iv-line-2);border-radius:var(--iv-r);
  background:var(--iv-panel-2)}

/* ============ B-7 素材批量操作条 ============ */
.iv-bulk{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-2);padding:6px 8px;border:1px solid var(--iv-line-2);
  border-radius:var(--iv-r);background:var(--iv-panel-2)}
.iv-row-check{flex:none;margin-right:2px}

/* ============ B-8 资源多参考图 ============ */
.iv-thumb-wrap{position:relative;flex:none;line-height:0}
.iv-thumb-more{position:absolute;right:2px;bottom:2px;padding:0 3px;border-radius:var(--iv-r-xs);background:var(--iv-monitor);
  color:#cfd3d8;font-family:var(--iv-mono);font-size:var(--iv-fs-micro);line-height:1.4}
.iv-refs-editor{display:grid;gap:var(--iv-sp-3);padding:7px 9px;border:1px solid var(--iv-line-2);border-radius:var(--iv-r);
  background:var(--iv-panel-2)}

/* ============ 时间轴：监视器 / transport / 轨道 ============ */
.iv-monitor{position:relative;min-height:168px;border-radius:var(--iv-r-sm);overflow:hidden;display:grid;place-items:center;
  background:radial-gradient(130% 130% at 50% 0%,#1c1f27 0%,var(--iv-monitor) 72%);
  border:1px solid var(--iv-line-2);box-shadow:inset 0 1px 6px color-mix(in srgb,#000 45%,transparent)}
.iv-monitor img,.iv-monitor video{max-width:100%;max-height:200px;display:block}
.iv-mon-tc{position:absolute;left:8px;top:7px;font-family:var(--iv-mono);font-size:var(--iv-fs-meta);color:#cfd3d8;
  background:color-mix(in srgb,#000 60%,transparent);border:1px solid color-mix(in srgb,#fff 14%,transparent);
  border-radius:var(--iv-r-xs);padding:1px 6px;font-variant-numeric:tabular-nums}
.iv-mon-badge{position:absolute;right:8px;top:7px;font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);letter-spacing:.1em;color:#9aa0a8;
  background:color-mix(in srgb,#000 60%,transparent);border:1px solid color-mix(in srgb,#fff 12%,transparent);
  border-radius:var(--iv-r-xs);padding:2px 6px;text-transform:uppercase}
.iv-mon-sub{position:absolute;left:0;right:0;bottom:9px;padding:0 10px;text-align:center;pointer-events:none;
  color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 2px rgba(0,0,0,.7)}
.iv-transport{display:flex;align-items:center;gap:var(--iv-sp-4);padding:5px 7px;border:1px solid var(--iv-line);
  border-radius:var(--iv-r);background:var(--iv-panel-2)}
.iv-tp-btn{width:24px;height:24px;display:grid;place-items:center;border-radius:var(--iv-r);flex:none;
  border:1px solid var(--iv-line-2);background:var(--iv-panel-2);color:var(--iv-tx2);cursor:pointer}
.iv-tp-btn:hover{color:var(--iv-tx);background:var(--iv-panel-3)}
.iv-tp-btn--play{color:var(--iv-on-acc);background:var(--iv-acc);border-color:transparent}
.iv-tp-btn--play:hover{background:var(--iv-acc-deep);color:var(--iv-on-acc)}
.iv-tc-now{font-family:var(--iv-mono);font-size:var(--iv-fs-body);color:var(--iv-tx);font-variant-numeric:tabular-nums;white-space:nowrap}
.iv-tc-total{font-family:var(--iv-mono);font-size:var(--iv-fs-meta);color:var(--iv-tx3);white-space:nowrap}
.iv-zoom{display:flex;align-items:center;gap:var(--iv-sp-2);margin-left:auto;font-size:var(--iv-fs-meta);color:var(--iv-tx3);white-space:nowrap}
.iv-zoom .iv-scrub{max-width:64px;flex:none}
.iv-tl{--iv-tl-head:80px;position:relative;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2);overflow:hidden}
.iv-ruler{position:relative;height:16px;margin-left:var(--iv-tl-head);border-bottom:1px solid var(--iv-line-2);
  background:var(--iv-panel-3)}
.iv-ruler i{position:absolute;top:0;bottom:0;width:1px;background:var(--iv-line-2)}
.iv-ruler b{position:absolute;top:2px;font-family:var(--iv-mono);font-size:var(--iv-fs-tick);font-weight:var(--iv-fw-regular);color:var(--iv-tx2);
  transform:translateX(-50%);font-variant-numeric:tabular-nums}
.iv-tracks{position:relative}
.iv-track{display:grid;grid-template-columns:var(--iv-tl-head) minmax(0,1fr);align-items:stretch;border-bottom:1px solid var(--iv-line)}
.iv-track:last-child{border-bottom:0}
.iv-t-head{display:flex;flex-direction:column;justify-content:center;gap:0;padding:5px 0 5px 8px;
  border-right:1px solid var(--iv-line);background:var(--iv-panel-3)}
.iv-t-head .micro{font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
/* 音频轨淡入淡出：轨头窄，数值 + 显式增减按钮必须 Compact，不能靠原生 spinner（会吃掉数值） */
.iv-t-fade{display:flex;flex-direction:column;align-items:flex-start;gap:var(--iv-sp-1);min-width:0;margin-top:3px}
.iv-t-fade .micro{white-space:nowrap;color:var(--iv-tx2)}
.iv-t-fade-row{display:flex;align-items:center;flex-wrap:wrap;gap:var(--iv-sp-1);min-width:0}
.iv-t-fade-btn{width:16px;height:18px;padding:0;display:inline-flex;align-items:center;justify-content:center;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel-2);
  color:var(--iv-tx);font-size:var(--iv-fs-micro);line-height:1;cursor:pointer}
.iv-t-fade-btn:hover{background:var(--iv-acc-soft);color:var(--iv-acc-text)}
.iv-t-fade-btn:focus-visible{outline:2px solid var(--iv-acc);outline-offset:1px}
.iv-t-fade .iv-input{width:36px;height:18px;padding:0 2px;font-size:var(--iv-fs-micro);box-sizing:border-box;text-align:center}
/* P1：BGM 情绪切点——轨头计数 + 两个 Compact 按钮（文字按钮，不用图标，窄轨头也读得出） */
.iv-t-cuts{display:flex;flex-direction:column;align-items:flex-start;gap:var(--iv-sp-1);min-width:0;margin-top:3px}
.iv-t-cuts .micro{white-space:nowrap;color:var(--iv-tx2);font-variant-numeric:tabular-nums}
.iv-cut-btn{height:18px;padding:0 var(--iv-sp-2);display:inline-flex;align-items:center;justify-content:center;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel-2);
  color:var(--iv-tx);font-size:var(--iv-fs-micro);line-height:1;cursor:pointer;white-space:nowrap}
.iv-cut-btn:hover:not(:disabled){background:var(--iv-acc-soft);color:var(--iv-acc-text)}
.iv-cut-btn:disabled{opacity:.5;cursor:not-allowed}
.iv-cut-btn:focus-visible{outline:2px solid var(--iv-acc);outline-offset:1px}
/* P2：人声增强——80px 窄轨头里用下拉三档（关/轻/强），文案即语义，不再加参数面板 */
.iv-t-voice{display:flex;flex-direction:column;align-items:flex-start;gap:var(--iv-sp-1);min-width:0;margin-top:3px}
.iv-t-voice .micro{white-space:nowrap;color:var(--iv-tx2)}
.iv-t-voice .iv-select{width:100%;height:18px;font-size:var(--iv-fs-micro);padding:0 14px 0 3px}
/* 空音频轨：四组高级控件收进开关，控件仍在 DOM（测试与快捷键口径不变），只隐藏视觉 */
.iv-t-more{height:18px;padding:0 var(--iv-sp-1);display:inline-flex;align-items:center;gap:var(--iv-sp-1);
  border:1px dashed var(--iv-line-2);border-radius:var(--iv-r-xs);background:transparent;
  color:var(--iv-tx2);font-size:var(--iv-fs-micro);cursor:pointer;white-space:nowrap}
.iv-t-more:hover:not(:disabled){color:var(--iv-acc-text);border-color:var(--iv-acc);background:var(--iv-acc-soft)}
.iv-t-fade[hidden],.iv-t-cuts[hidden],.iv-t-voice[hidden]{display:none}
.iv-t-kind{font-size:var(--iv-fs-micro);color:var(--iv-tx2)}
.iv-t-lane{position:relative;padding:4px 8px;display:flex;flex-direction:column;gap:var(--iv-sp-2);min-height:40px}
/* F15：空轨从"一行灰字"改成可点入口（文案 + 从素材添加），窄面板下整体换行不挤出泳道
   2026-12-20：再收一层——居中虚线提示把空泳道变成明确的拖放区，不再是一大片无意义灰底 */
.iv-t-empty{flex:1 1 auto;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:var(--iv-sp-2);
  min-width:0;min-height:38px;padding:var(--iv-sp-1) var(--iv-sp-2);border:1px dashed var(--iv-line-2);
  border-radius:var(--iv-r);background:color-mix(in srgb,var(--iv-panel) 55%,transparent)}
.iv-t-empty .iv-meta{margin:0;color:var(--iv-tx3)}
.iv-t-empty .iv-ico{color:var(--iv-tx3)}
/* B5：片段按**时间**绝对定位（left=起点比例、width=时长比例），拖拽/手柄才有"落点即时间" */
.iv-clips{position:relative;display:block;height:58px}
.iv-clip{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:16px;flex-basis:auto;min-height:34px;
  padding:3px 7px 3px 9px;border-radius:var(--iv-r-xs);border:1px solid var(--iv-line-2);background:var(--iv-panel);
  font-size:var(--iv-fs-meta);position:absolute;top:0;bottom:0;overflow:hidden;cursor:grab}
.iv-clip:active{cursor:grabbing}
.iv-clip--sel{border-color:var(--iv-solid);box-shadow:0 0 0 2px color-mix(in srgb,var(--iv-solid) 35%,transparent)}
/* B5：左右手柄改起点/时长 */
.iv-clip-h{position:absolute;top:0;bottom:0;width:8px;cursor:col-resize;z-index:var(--iv-z-sticky);border:0;background:transparent;padding:0}
.iv-clip-h--l{left:0}
.iv-clip-h--r{right:0}
.iv-clip-h::after{content:"";position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);
  width:2px;height:16px;border-radius:var(--iv-r-xs);background:color-mix(in srgb,currentColor 42%,transparent)}
.iv-clip-h:hover::after{background:var(--iv-acc);width:3px}
/* B5：放置落点高亮 */
.iv-t-lane--drop{background:var(--iv-acc-soft);outline:1px dashed var(--iv-acc);outline-offset:-2px}
.iv-clip::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px}
.iv-clip--video{border-color:color-mix(in srgb,var(--iv-tx2) 45%,transparent);
  background:linear-gradient(90deg,color-mix(in srgb,var(--iv-tx2) 10%,transparent),transparent 46%),var(--iv-panel)}
.iv-clip--video::before{background:var(--iv-tx2)}
.iv-clip--audio{border-color:color-mix(in srgb,var(--iv-ok) 45%,transparent);
  background:linear-gradient(90deg,var(--iv-ok-soft),transparent 46%),var(--iv-panel)}
.iv-clip--audio::before{background:var(--iv-ok)}
.iv-clip--subtitle{border-color:color-mix(in srgb,var(--iv-warn) 45%,transparent);
  background:linear-gradient(90deg,var(--iv-warn-soft),transparent 46%),var(--iv-panel)}
.iv-clip--subtitle::before{background:var(--iv-warn)}
.iv-clip-top{display:flex;align-items:center;gap:var(--iv-sp-2);min-width:0}
.iv-clip-top .iv-ico{color:var(--iv-tx3)}
.iv-clip-dur{margin-left:auto;font-family:var(--iv-mono);font-size:var(--iv-fs-micro);color:var(--iv-tx3);white-space:nowrap;font-variant-numeric:tabular-nums}
.iv-clip-row{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
/* P2-3 L1：画面片段上的审片评论角标（条数）；完整内容在 title 里 */
.iv-clip-notes{display:inline-flex;align-items:center;padding:0 var(--iv-sp-1);height:14px;
  border-radius:var(--iv-r-pill);background:var(--iv-warn-soft);color:var(--iv-warn-text);
  font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);font-variant-numeric:tabular-nums;white-space:nowrap}
/* P2-3 L2：结构导入的缺素材片段——虚线框 + 标记，别画成空轨道 */
.iv-clip--missing{border-style:dashed;border-color:var(--iv-warn);background:var(--iv-warn-soft)}
.iv-clip-missing{display:inline-flex;align-items:center;padding:0 var(--iv-sp-1);height:14px;
  border-radius:var(--iv-r-pill);background:var(--iv-warn-soft);color:var(--iv-warn-text);
  font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-medium);white-space:nowrap}
.iv-clip .iv-input{height:18px;font-size:var(--iv-fs-meta);width:56px;padding:0 4px}
.iv-clip .iv-select{height:18px;font-size:var(--iv-fs-meta);width:74px;padding:0 16px 0 5px}
.iv-clip .iv-color{width:22px;height:18px}
.iv-clip .iv-btn{height:18px;width:18px;padding:0;border-color:transparent;background:transparent;color:var(--iv-tx3);margin-left:auto}
.iv-clip .iv-btn:hover:not(:disabled){color:var(--iv-danger-text);background:var(--iv-danger-soft)}
/* 播放头用红（NLE 惯例，Premiere/达芬奇同款）：与琥珀字幕轨、蓝色情绪切点三色分离。
   描边用面板色，保证它压在深色视频缩略图或浅色字幕块上都清晰。 */
.iv-playhead{position:absolute;top:0;bottom:0;width:2px;background:var(--iv-danger);box-shadow:0 0 0 1px var(--iv-panel);z-index:var(--iv-z-playhead);pointer-events:none}
.iv-playhead::before{content:"";position:absolute;top:0;left:-4px;border:5px solid transparent;border-top:6px solid var(--iv-danger)}
/* P1：情绪切点刻度——压在手柄层下面、不吃鼠标（拖手柄时靠吸附对齐，不靠点它） */
.iv-cut-point{position:absolute;top:2px;bottom:2px;width:1px;background:var(--iv-acc);opacity:.8;pointer-events:none;z-index:var(--iv-z-sticky)}
.iv-cut-point::before{content:"";position:absolute;top:-1px;left:-2px;width:5px;height:5px;border-radius:50%;background:var(--iv-acc)}
/* P1：节拍网格线——比情绪切点更淡更细，每 4 拍一条略强的线，避免满屏同权重 */
.iv-beat-line{position:absolute;top:3px;bottom:3px;width:1px;background:var(--iv-tx2);opacity:.28;pointer-events:none;z-index:var(--iv-z-sticky)}
.iv-beat-line--strong{opacity:.55;background:var(--iv-acc)}
/* F-64 导出前检查：结果块横跨整条导出条，问题逐条列出；带时间的可点跳播放头 */
.iv-preflight{flex:1 1 100%;display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0}
.iv-preflight .iv-hint{margin:0}
.iv-preflight-list{margin:0;padding-left:var(--iv-sp-4);display:flex;flex-direction:column;gap:var(--iv-sp-1);
  font-size:var(--iv-fs-micro);color:var(--iv-warn-text)}
.iv-preflight-list li{line-height:1.5}
.iv-preflight-jump{padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;
  cursor:pointer;text-decoration:underline dotted}
.iv-preflight-jump:hover{color:var(--iv-acc-text)}

/* ============ 工作流画布 ============ */
/* 工作流画布：顶栏（模板/编辑/运行）+ 左侧节点库 + 画布 + 底部状态条。
   布局口径对齐 ComfyUI / LiblibAI 的节点式工作区：库在左、画布吃满剩余、参数与日志都不常驻挤占高度。 */
.iv-workflow{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0;min-height:0;flex:1 1 auto;
  container-type:inline-size;container-name:iv-canvas}
.iv-wf-head{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;min-width:0}
.iv-wf-head-main{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;min-width:0}
.iv-wf-tpl{display:inline-flex;align-items:center;gap:var(--iv-sp-2);min-width:0}
.iv-wf-tpl .iv-select{max-width:196px;height:20px}
.iv-wf-head-run{margin-left:auto;display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
/* 运行组右置独立成块（D4）：1px 竖线与其他工具组隔开；没有 run 回调时不留孤零零一条线。 */
.iv-wf-head-run:not(:empty){padding-left:var(--iv-sp-3);border-left:1px solid var(--iv-line-2)}
.iv-btn-badge{font-family:var(--iv-mono);font-size:var(--iv-fs-micro);line-height:1;color:var(--iv-tx3);font-variant-numeric:tabular-nums}
.iv-wf-body{display:flex;gap:var(--iv-sp-2);min-width:0;min-height:0;flex:1 1 auto;align-items:stretch}
/* 节点库：分组 + 检索；窄容器收成图标条（44px），不牺牲画布 */
.iv-wf-lib{width:184px;flex:none;display:flex;flex-direction:column;gap:var(--iv-sp-2);min-height:0;padding:6px;
  border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2);transition:width var(--iv-dur-1) ease}
.iv-wf-lib-head{display:flex;align-items:center;gap:var(--iv-sp-2);min-width:0}
.iv-wf-lib-title{display:inline-flex;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-bold);
  letter-spacing:.08em;text-transform:uppercase;color:var(--iv-tx3);white-space:nowrap}
.iv-wf-lib-title .iv-ico{color:var(--iv-acc-text)}
.iv-wf-lib-toggle{margin-left:auto;width:18px;height:18px;display:grid;place-items:center;flex:none;padding:0;
  border:0;border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx3);cursor:pointer}
.iv-wf-lib-toggle:hover{color:var(--iv-tx);background:var(--iv-panel-3)}
.iv-wf-lib-toggle .iv-ico{transform:rotate(90deg);transition:transform .12s ease}
[data-workflow-library-collapsed=true] .iv-wf-lib-toggle .iv-ico{transform:rotate(-90deg)}
.iv-wf-lib-search{display:flex;align-items:center;gap:var(--iv-sp-2);height:23px;padding:0 6px;flex:none;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel);color:var(--iv-tx3)}
.iv-wf-lib-search:focus-within{border-color:var(--iv-acc)}
.iv-input--bare{flex:1 1 auto;min-width:0;height:100%;padding:0;border:0;background:transparent;color:var(--iv-tx);
  font:inherit;font-size:var(--iv-fs-meta);outline:none}
.iv-wf-lib-body{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-height:0;overflow:auto;scrollbar-gutter:stable}
.iv-wf-lib-group{display:flex;flex-direction:column;gap:var(--iv-sp-1)}
.iv-wf-lib-group+.iv-wf-lib-group{margin-top:5px}
.iv-wf-lib-group-title{padding:2px 4px;font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-bold);letter-spacing:.09em;
  text-transform:uppercase;color:var(--iv-tx3);white-space:nowrap}
.iv-wf-lib-item{display:flex;align-items:center;gap:var(--iv-sp-3);height:23px;padding:0 5px;min-width:0;text-align:left;
  border:1px solid transparent;border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx2);
  font:inherit;font-size:var(--iv-fs-meta);cursor:grab;transition:background var(--iv-dur-1) ease,color var(--iv-dur-1) ease}
.iv-wf-lib-item:hover{background:var(--iv-panel);border-color:var(--iv-line-2);color:var(--iv-tx)}
.iv-wf-lib-item:active{cursor:grabbing}
.iv-wf-lib-item .iv-ico{flex:none;color:var(--iv-acc-text)}
.iv-wf-lib-item[data-workflow-availability=planned]{color:var(--iv-tx3)}
.iv-wf-lib-item[data-workflow-availability=planned] .iv-ico{color:var(--iv-tx3)}
.iv-wf-lib-item-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.iv-wf-lib-item-tag{flex:none;font-size:var(--iv-fs-micro);color:var(--iv-tx3);border:1px dashed var(--iv-line-2);
  border-radius:var(--iv-r-pill);padding:0 4px;line-height:13px}
.iv-wf-lib-item-tag--noexec{color:var(--iv-warn-text);border-color:color-mix(in srgb,var(--iv-warn) 38%,transparent)}
[data-workflow-library-collapsed=true] .iv-wf-lib{width:40px;padding:6px 4px}
[data-workflow-library-collapsed=true] .iv-wf-lib-search,
[data-workflow-library-collapsed=true] .iv-wf-lib-title,
[data-workflow-library-collapsed=true] .iv-wf-lib-group-title,
[data-workflow-library-collapsed=true] .iv-wf-lib-item-name,
[data-workflow-library-collapsed=true] .iv-wf-lib-item-tag{display:none}
[data-workflow-library-collapsed=true] .iv-wf-lib-item{justify-content:center;padding:0}
/* 窄容器：收窄到 132px 仍保留功能名（默认不最小化）；只有用户手动折叠时才收成图标条。 */
@container iv-canvas (max-width:880px){
  .iv-wf-lib{width:132px;padding:6px 4px}
  .iv-wf-lib-item-name{font-size:var(--iv-fs-micro)}
  .iv-wf-lib-item-tag{display:none}
}
.iv-flow{position:relative;flex:1 1 auto;min-width:0;min-height:280px;border:1px solid var(--iv-line);
  border-radius:var(--iv-r);overflow:hidden;background:var(--iv-panel-2)}
.iv-flow-zoombadge{position:absolute;top:8px;left:8px;z-index:var(--iv-z-canvas-hud);pointer-events:none;padding:0 6px;
  border:1px solid var(--iv-line);border-radius:var(--iv-r-pill);background:var(--iv-panel);
  color:var(--iv-tx3);font-family:var(--iv-mono);font-size:var(--iv-fs-meta);font-variant-numeric:tabular-nums}
.iv-flow-minimap{background:var(--iv-panel-2)!important;border:1px solid var(--iv-line)!important;
  border-radius:var(--iv-r-xs)!important;margin:8px!important}
.iv-flow-hint{position:absolute;inset:0;display:grid;place-items:center;margin:0;pointer-events:none;
  color:var(--iv-tx3);font-size:var(--iv-fs-meta)}
/* 空画布起步卡：模板 / 空白 / 导入（第一次进来不该是一大片无声的空白） */
.iv-wf-onboard{position:absolute;inset:0;z-index:var(--iv-z-canvas-pop);display:grid;place-items:center;padding:20px;pointer-events:none}
.iv-wf-onboard-card{pointer-events:auto;width:min(540px,100%);display:flex;flex-direction:column;gap:var(--iv-sp-4);padding:16px;
  border:1px solid var(--iv-line);border-radius:var(--iv-r-lg);background:var(--iv-surface);box-shadow:var(--iv-shadow-2)}
.iv-wf-onboard-eyebrow{display:inline-flex;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-micro);
  font-weight:var(--iv-fw-bold);letter-spacing:.08em;text-transform:uppercase;color:var(--iv-tx3)}
.iv-wf-onboard-eyebrow .iv-ico{color:var(--iv-acc-text)}
.iv-wf-onboard-hint{margin:0;font-size:var(--iv-fs-meta);line-height:1.5;color:var(--iv-tx2)}
.iv-wf-onboard-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--iv-sp-3)}
/* 空态模板卡是这张起步卡唯一的主操作，按 CTA 档给到 34px 视觉高度与强调边框（W-e）。 */
.iv-wf-onboard-tpl{display:flex;flex-direction:column;justify-content:center;gap:var(--iv-sp-1);min-height:34px;
  padding:8px 12px;text-align:left;cursor:pointer;border:1px solid color-mix(in srgb,var(--iv-acc) 32%,var(--iv-line-2));
  border-radius:var(--iv-r);background:var(--iv-panel-2);color:var(--iv-tx2);font:inherit;font-weight:var(--iv-fw-medium);
  transition:border-color var(--iv-dur-1) ease,background var(--iv-dur-1) ease,color var(--iv-dur-1) ease}
.iv-wf-onboard-tpl:hover{border-color:var(--iv-acc);background:var(--iv-acc-soft);color:var(--iv-tx)}
.iv-wf-onboard-tpl-name{font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-wf-onboard-tpl-meta{font-family:var(--iv-mono);font-size:var(--iv-fs-meta);color:var(--iv-tx3)}
.iv-wf-onboard-foot{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;margin-top:2px}
/* 选中态动作条：浮在画布顶上，空选时淡出但不移出 DOM（快捷键与读屏仍可达） */
.iv-wf-selectbar{position:absolute;top:7px;left:50%;transform:translateX(-50%);z-index:var(--iv-z-canvas-pop);display:flex;align-items:center;
  gap:var(--iv-sp-1);max-width:calc(100% - 16px);padding:3px 5px;border:1px solid var(--iv-line);border-radius:var(--iv-r-pill);
  background:var(--iv-surface);box-shadow:var(--iv-shadow-2);transition:opacity .12s ease}
.iv-wf-selectbar[data-empty=true]{opacity:0;pointer-events:none}
.iv-wf-selectbar-count{padding:0 4px;font-size:var(--iv-fs-micro);color:var(--iv-tx3);white-space:nowrap;
  font-variant-numeric:tabular-nums}
.iv-wf-progress{position:absolute;top:0;left:0;right:0;z-index:var(--iv-z-canvas-pop);height:2px;
  background:color-mix(in srgb,var(--iv-acc) 16%,transparent);pointer-events:none}
.iv-wf-progress>i{display:block;height:100%;background:var(--iv-acc);transition:width .3s ease}
/* 参数检视器：浮在右上，不占画布高度（选中才出现） */
.iv-wf-inspector{position:absolute;top:7px;right:7px;z-index:var(--iv-z-drawer);width:300px;max-height:calc(100% - 14px);
  overflow:auto;background:var(--iv-surface);box-shadow:var(--iv-shadow-2)}
.iv-wf-inspector-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium);letter-spacing:0;text-transform:none;color:var(--iv-tx)}
/* 模型选择器在检视器里竖排：下拉占满一行，默认值说明单独一行（不挤成两列） */
.iv-wf-inspector .iv-model-pick{flex-direction:column;align-items:stretch;gap:var(--iv-sp-1);min-width:0}
.iv-wf-inspector .iv-model-pick .iv-select{width:100%}
.iv-wf-inspector .iv-model-pick-default{font-size:var(--iv-fs-micro);color:var(--iv-tx3);white-space:normal;line-height:1.4}
.iv-wf-inspector-close{width:18px;height:18px;display:grid;place-items:center;flex:none;padding:0;border:0;
  border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx3);cursor:pointer}
.iv-wf-inspector-close:hover{color:var(--iv-tx);background:var(--iv-panel-3)}
.iv-wf-inspector-output{display:inline-flex;align-items:center;gap:var(--iv-sp-2);height:20px;padding:0 6px;align-self:start;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel-2);
  color:var(--iv-tx2);font:inherit;font-size:var(--iv-fs-meta);cursor:pointer}
.iv-wf-inspector-output:hover{border-color:var(--iv-acc);color:var(--iv-tx);background:var(--iv-acc-soft)}
/* 引用区：上游入边即引用，逐条可删（断开连线）；与画布连线同一事实源 */
.iv-wf-refs,.iv-wf-refs-head,.iv-wf-refs-list{display:flex;flex-direction:column;min-width:0}
.iv-wf-refs{gap:var(--iv-sp-2)}
.iv-wf-refs-head,.iv-wf-refs-list{gap:var(--iv-sp-1)}
.iv-wf-inspector-title-input{flex:1 1 auto;min-width:0;height:22px;padding:0 var(--iv-sp-2);font:inherit;
  font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-wf-refs-thumb{display:grid;place-items:center;flex:none;width:44px;height:30px;overflow:hidden;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-monitor)}
.iv-wf-refs-thumb img,.iv-wf-refs-thumb video{width:100%;height:100%;object-fit:contain;display:block;border-radius:0}
.iv-wf-refs-thumb--icon{color:var(--iv-tx3)}
/* 引用节点的文件选择器：宽幅网格 + 大缩略图，自动命名的文件靠图辨认 */
.iv-wf-pick{position:relative;min-width:0}
.iv-wf-pick-trigger{display:flex;width:100%;align-items:center;gap:var(--iv-sp-2);min-width:0;height:44px;padding:var(--iv-sp-1) var(--iv-sp-2);
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel-2);
  color:var(--iv-tx);font:inherit;font-size:var(--iv-fs-meta);text-align:left;cursor:pointer}
.iv-wf-pick-trigger:hover{border-color:var(--iv-acc)}
.iv-wf-pick-labels{display:flex;flex:1 1 auto;flex-direction:column;gap:var(--iv-sp-1);min-width:0}
.iv-wf-pick-name{color:var(--iv-tx)}
.iv-wf-pick-sub{font-size:var(--iv-fs-micro);color:var(--iv-tx3)}
/* 浮层按视口定位（left/top/width 由组件内联给出），不被 266px 的检视器裁成一小条 */
.iv-wf-pick-pop{position:fixed;top:0;left:0;width:480px;z-index:var(--iv-z-tip);
  display:flex;flex-direction:column;gap:var(--iv-sp-2);padding:var(--iv-sp-2);border:1px solid var(--iv-line);
  border-radius:var(--iv-r-sm);background:var(--iv-surface);box-shadow:var(--iv-shadow-3)}
.iv-wf-pick-head{display:flex;align-items:center;justify-content:space-between;gap:var(--iv-sp-2)}
.iv-wf-pick-head-title{font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-wf-pick-close{display:grid;place-items:center;flex:none;width:20px;height:20px;padding:0;border:0;
  border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx3);cursor:pointer}
.iv-wf-pick-close:hover{background:var(--iv-panel-3);color:var(--iv-tx)}
.iv-wf-pick-search-wrap{display:flex;align-items:center;gap:var(--iv-sp-2);color:var(--iv-tx3)}
.iv-wf-pick-search{flex:1 1 auto;min-width:0}
.iv-wf-pick-clear-query{display:grid;place-items:center;flex:none;width:20px;height:20px;padding:0;border:0;
  border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx3);cursor:pointer}
.iv-wf-pick-clear-query:hover{background:var(--iv-panel-3);color:var(--iv-tx)}
.iv-wf-pick-list{display:flex;flex-direction:column;gap:var(--iv-sp-2);max-height:330px;overflow:auto;scrollbar-gutter:stable}
.iv-wf-pick-none{flex:none;width:100%;height:26px;border:1px dashed var(--iv-line-2);border-radius:var(--iv-r-xs);
  background:transparent;color:var(--iv-tx3);font:inherit;font-size:var(--iv-fs-meta);cursor:pointer}
.iv-wf-pick-none:hover{border-color:var(--iv-danger);color:var(--iv-danger-text)}
.iv-wf-pick-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--iv-sp-2)}
.iv-wf-pick-card{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0;padding:var(--iv-sp-1);
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel-2);
  color:var(--iv-tx2);font:inherit;text-align:left;cursor:pointer}
.iv-wf-pick-card:hover,.iv-wf-pick-card.is-cursor{border-color:var(--iv-acc);background:var(--iv-acc-soft)}
.iv-wf-pick-card.is-on{border-color:var(--iv-acc);color:var(--iv-tx);background:var(--iv-acc-soft)}
.iv-wf-pick-card-media{position:relative;display:block;width:100%;height:92px;overflow:hidden;
  border-radius:var(--iv-r-xs);background:var(--iv-monitor)}
.iv-wf-pick-check{position:absolute;top:4px;right:4px;display:grid;place-items:center;width:16px;height:16px;
  border-radius:50%;background:var(--iv-acc);color:var(--iv-surface)}
.iv-wf-pick-card-name{font-size:var(--iv-fs-meta);color:var(--iv-tx)}
.iv-wf-pick-card-meta{font-size:var(--iv-fs-micro);color:var(--iv-tx3)}
.iv-wf-pick-thumb{flex:none;width:36px;height:24px;object-fit:contain;display:block;
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-monitor)}
.iv-wf-pick-thumb--lg{width:100%;height:100%;border:0;border-radius:0;background:transparent}
.iv-wf-pick-thumb--empty{background:var(--iv-panel-3)}
.iv-wf-pick-empty{display:flex;flex-direction:column;align-items:center;gap:var(--iv-sp-2);
  padding:var(--iv-sp-4) 0;color:var(--iv-tx3)}
.iv-wf-pick-foot{padding-top:var(--iv-sp-1);border-top:1px solid var(--iv-line);
  font-size:var(--iv-fs-micro);color:var(--iv-tx3)}
.iv-wf-refs-title{font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-wf-refs-head .iv-meta{font-size:var(--iv-fs-micro);line-height:1.4;white-space:normal}
.iv-wf-refs-empty{padding:var(--iv-sp-2) 0}
.iv-wf-refs-row{display:flex;align-items:center;gap:var(--iv-sp-2);min-width:0;padding:var(--iv-sp-1) var(--iv-sp-2);
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r-xs);background:var(--iv-panel-2);color:var(--iv-tx2)}
.iv-wf-refs-name{flex:1 1 auto;min-width:0;font-size:var(--iv-fs-meta)}
.iv-wf-refs-remove{display:grid;place-items:center;flex:none;width:18px;height:18px;padding:0;border:0;
  border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx3);cursor:pointer}
.iv-wf-refs-remove:hover{color:var(--iv-danger-text);background:var(--iv-panel-3)}
.iv-wf-refs-remove:focus-visible{outline:2px solid var(--iv-acc);outline-offset:1px}
/* 双击空白处的快速添加 */
.iv-wf-quick{position:absolute;z-index:var(--iv-z-tip);width:216px;display:flex;flex-direction:column;gap:var(--iv-sp-2);
  padding:6px;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-surface);
  box-shadow:var(--iv-shadow-2);transform:translate(6px,6px)}
.iv-wf-quick .iv-input{height:23px}
.iv-wf-quick-list{display:flex;flex-direction:column;gap:var(--iv-sp-1);max-height:210px;overflow:auto}
.iv-wf-quick-item{display:flex;align-items:center;gap:var(--iv-sp-3);height:23px;padding:0 6px;text-align:left;
  border:0;border-radius:var(--iv-r-xs);background:transparent;color:var(--iv-tx2);
  font:inherit;font-size:var(--iv-fs-meta);cursor:pointer}
.iv-wf-quick-item:hover{background:var(--iv-acc-soft);color:var(--iv-tx)}
.iv-wf-quick-item .iv-ico{color:var(--iv-acc-text)}
/* 状态条：节点/连线 + 校验 + 运行，替代原来散在画布下方的几行说明 */
.iv-wf-status{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;padding:0 1px;
  font-size:var(--iv-fs-meta);color:var(--iv-tx3)}
.iv-wf-status-count{font-family:var(--iv-mono);font-variant-numeric:tabular-nums}
.iv-wf-status-flag{display:inline-flex;align-items:center;gap:var(--iv-sp-1)}
.iv-wf-status-flag--ok{color:var(--iv-ok-text)}
.iv-wf-status-flag--err{color:var(--iv-danger-text)}
/* F10：planned 是预期状态，按状态色表用 warn（与工具条「N 个问题」胶囊同色），不染红 */
.iv-wf-status-flag--warn{color:var(--iv-warn-text)}
.iv-wf-status-run{display:inline-flex;align-items:center;gap:var(--iv-sp-2)}
.iv-wf-status-note{margin-left:auto;font-size:var(--iv-fs-micro);color:var(--iv-tx3);opacity:.85;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46%}
.iv-issues{display:grid;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);border-radius:var(--iv-r);padding:6px 9px;border:1px solid var(--iv-line)}
.iv-issues strong{font-size:var(--iv-fs-meta);font-weight:var(--iv-fw-bold);letter-spacing:.06em;opacity:.9;display:inline-flex;align-items:center;gap:var(--iv-sp-2);text-transform:uppercase}
.iv-issues[data-ok=true]{color:var(--iv-ok-text);background:var(--iv-ok-soft);border-color:color-mix(in srgb,var(--iv-ok) 28%,transparent)}
.iv-issues[data-ok=false]{color:var(--iv-danger-text);background:var(--iv-danger-soft);border-color:color-mix(in srgb,var(--iv-danger) 28%,transparent)}
.iv-issues span{display:inline-flex;align-items:center;gap:var(--iv-sp-2)}
/* F8：带节点归属的问题做成按钮，点了能跳到那张卡；连线类问题仍是纯文本 */
.iv-issues .iv-issue{display:inline-flex;align-items:center;gap:var(--iv-sp-2);font:inherit;color:inherit;
  background:none;border:0;padding:2px 5px;margin:-2px -5px;border-radius:calc(var(--iv-r) - 2px);
  text-align:left;cursor:pointer;min-width:0}
.iv-issues .iv-issue:hover{background:color-mix(in srgb,currentColor 14%,transparent)}
.iv-issues .iv-issue:focus-visible{outline:2px solid var(--iv-acc);outline-offset:1px}
.iv-issues .iv-issue[data-workflow-issue-focus=true]{background:color-mix(in srgb,currentColor 20%,transparent);
  font-weight:var(--iv-fw-medium)}
.iv-run{display:grid;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);border:1px solid var(--iv-line);border-radius:var(--iv-r);padding:6px 9px;background:var(--iv-panel-2)}
.iv-run-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-run-head strong{font-size:var(--iv-fs-meta);font-weight:var(--iv-fw-bold);letter-spacing:.08em;color:var(--iv-tx3);text-transform:uppercase}
.iv-run-history{display:flex;flex-wrap:wrap;gap:var(--iv-sp-2)}
.iv-run-item{border:1px solid var(--iv-line-2);background:var(--iv-panel);color:var(--iv-tx2);border-radius:var(--iv-r-pill);
  font:inherit;font-size:var(--iv-fs-meta);padding:1px 8px;cursor:pointer;white-space:nowrap}
.iv-run-item:hover{border-color:color-mix(in srgb,currentColor 35%,transparent);color:var(--iv-tx)}
.iv-run-item[data-workflow-run-item-selected=true]{border-color:var(--iv-acc);color:var(--iv-tx);background:var(--iv-acc-soft)}
.iv-run-nodes{display:grid;gap:var(--iv-sp-1)}
.iv-node-run{display:flex;align-items:center;gap:var(--iv-sp-3);font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
.iv-node-run .iv-dot{width:5px;height:5px}
.iv-node-run[data-status=succeeded] .iv-dot{color:var(--iv-ok-text)}
.iv-node-run[data-status=failed] .iv-dot{color:var(--iv-danger-text)}
.iv-node-run[data-status=running] .iv-dot{color:var(--iv-acc-text);animation:iv-pulse 1.2s ease-in-out infinite}
.iv-node-run[data-status=cancelled] .iv-dot,.iv-node-run[data-status=skipped] .iv-dot{color:var(--iv-tx3)}
.iv-run-actions{display:flex;flex-wrap:wrap;gap:var(--iv-sp-2)}
/* disabled 按钮不触发原生 hover，tooltip 挂在包装层上；inline-flex 保持原按钮尺寸与对齐 */
.iv-run-wrap{display:inline-flex;max-width:100%}
.iv-run-wrap[data-workflow-run-disabled=true]{cursor:not-allowed}
/* 工作流日志抽屉：校验与运行明细默认收起，画布独占剩余高度 */
.iv-worklog{display:flex;flex-direction:column;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2);min-width:0}
.iv-worklog-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;width:100%;padding:5px 9px;
  border:0;background:transparent;color:var(--iv-tx2);font:inherit;font-size:var(--iv-fs-meta);text-align:left;cursor:pointer}
.iv-worklog-head:hover{color:var(--iv-tx)}
.iv-worklog-head strong{font-size:var(--iv-fs-meta);font-weight:var(--iv-fw-bold);letter-spacing:.06em;text-transform:uppercase;color:var(--iv-tx3)}
.iv-worklog-caret{transform:rotate(-90deg);transition:transform .12s ease}
[data-workflow-log-open=true] .iv-worklog-caret{transform:rotate(0deg)}
[data-workflow-log-toggle][aria-expanded=true]{border-color:var(--iv-acc);color:var(--iv-tx);background:var(--iv-acc-soft)}
.iv-worklog-body{display:grid;gap:var(--iv-sp-2);padding:0 9px 8px;max-height:190px;overflow:auto;scrollbar-gutter:stable}
.iv-worklog-body[hidden]{display:none}
/* 全屏画布：整个工作流区抬成覆盖视口的浮层。
   宿主在视口最上方叠着窗口 chrome（左侧菜单、右侧最小化/最大化/关闭），
   浮层若从 y=0 起排，工具条第一行会钻到菜单与窗控按钮下面。
   顶部让出 36px 安全区，工具条落到窗口 chrome 之下；其余三边仍是 10px。 */
.iv-workflow--max{position:fixed;inset:0;z-index:var(--iv-z-overlay);
  padding:calc(36px + var(--iv-sp-5)) var(--iv-sp-5) var(--iv-sp-5);
  background:var(--iv-surface);overflow:hidden}
.iv-workflow--max .iv-flow{min-height:0}
.iv-workflow--max .iv-worklog-body{max-height:240px}
/* ============ B-6 模板市场（分组卡片） ============ */
.iv-tpl{display:grid;gap:var(--iv-sp-5)}
.iv-tpl-group{display:grid;gap:var(--iv-sp-2)}
.iv-tpl-group-title{display:block}
.iv-tpl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:var(--iv-sp-3)}
.iv-tpl-card{display:grid;gap:var(--iv-sp-2);padding:8px 10px;text-align:left;border:1px solid var(--iv-line-2);border-radius:var(--iv-r);
  background:var(--iv-panel-2);color:var(--iv-tx2);cursor:pointer;transition:border-color var(--iv-dur-1) ease,background var(--iv-dur-1) ease}
.iv-tpl-card:hover{border-color:color-mix(in srgb,var(--iv-acc) 45%,transparent);background:var(--iv-acc-soft);color:var(--iv-tx)}
.iv-tpl-card .iv-ico{color:var(--iv-acc-text)}
.iv-tpl-name{display:flex;align-items:center;gap:var(--iv-sp-3);font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium);color:var(--iv-tx)}
.iv-tpl-desc{font-size:var(--iv-fs-meta);line-height:1.45;color:var(--iv-tx3)}
.iv-inspector{display:grid;gap:var(--iv-sp-2);border:1px solid var(--iv-line);border-radius:var(--iv-r);padding:7px 9px;background:var(--iv-panel-2)}
.iv-inspector-head{display:flex;align-items:center;gap:var(--iv-sp-3);font-size:var(--iv-fs-meta);font-weight:var(--iv-fw-bold);letter-spacing:.06em;
  color:var(--iv-tx3);text-transform:uppercase}
.iv-field{display:grid;grid-template-columns:92px minmax(0,1fr);gap:var(--iv-sp-3);align-items:center;font-size:var(--iv-fs-body)}
.iv-field>span{color:var(--iv-tx2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.iv-field .iv-input,.iv-field .iv-select{height:21px;font-size:var(--iv-fs-body)}
.iv-field textarea.iv-input{height:auto}
/* 提示词框下的说明走右列，不挤在 92px 的标签列里 */
.iv-field>span.iv-field-hint{grid-column:2;white-space:normal;line-height:1.5;margin-top:calc(var(--iv-sp-2) * -1)}

/* ---- xyflow 节点卡片（画布内） ---- */
.iv-node{position:relative;width:188px;border-radius:var(--iv-r);border:1px solid var(--iv-line-2);background:var(--iv-panel);
  color:var(--iv-tx);font-size:var(--iv-fs-body);box-shadow:0 1px 2px color-mix(in srgb,#000 8%,transparent)}
.iv-node[data-workflow-node-selected=true]{border-color:var(--iv-acc);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--iv-acc) 20%,transparent)}
.iv-node[data-workflow-node-availability=planned]{border-style:dashed}
.iv-node[data-workflow-node-invalid=true]{border-color:var(--iv-danger)}
/* F8：从问题列表跳过来时的高亮。描边加两下脉冲就停，不长期闪，也不动布局 */
.iv-node[data-workflow-issue-node=true]{border-color:var(--iv-warn);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--iv-warn) 26%,transparent);animation:iv-issue-focus 1.1s ease-out 2}
@keyframes iv-issue-focus{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--iv-warn) 60%,transparent)}
  100%{box-shadow:0 0 0 12px color-mix(in srgb,var(--iv-warn) 0%,transparent)}}
.iv-node[data-workflow-node-run-status=running]{border-color:var(--iv-acc);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--iv-acc) 22%,transparent);animation:iv-node-running 1.6s ease-in-out infinite}
/* 运行中的节点整卡给信号：描边呼吸 + 头部底色转成强调色。原来只有一个 7px 圆点在脉冲，
   画布缩到 76% 时几乎看不见（真机上「到底哪个节点在跑」要靠读日志）。 */
@keyframes iv-node-running{
  0%,100%{box-shadow:0 0 0 2px color-mix(in srgb,var(--iv-acc) 30%,transparent)}
  50%{box-shadow:0 0 0 7px color-mix(in srgb,var(--iv-acc) 6%,transparent)}}
@media (prefers-reduced-motion:reduce){.iv-node[data-workflow-node-run-status=running]{animation:none}}
.iv-node[data-workflow-node-run-status=failed]{border-color:color-mix(in srgb,var(--iv-danger) 60%,var(--iv-line-2))}
.iv-node-head{display:flex;align-items:center;gap:var(--iv-sp-3);padding:5px 8px;background:var(--iv-panel-3);
  border-bottom:1px solid var(--iv-line);border-radius:calc(var(--iv-r) - 1px) calc(var(--iv-r) - 1px) 0 0;
  font-weight:var(--iv-fw-medium);min-width:0}
.iv-node[data-workflow-node-group=generate] .iv-node-head{background:color-mix(in srgb,var(--iv-ok) 12%,var(--iv-panel-3))}
.iv-node[data-workflow-node-group=generate] .iv-node-head .iv-ico{color:var(--iv-ok-text)}
.iv-node[data-workflow-node-group=story] .iv-node-head{background:color-mix(in srgb,var(--iv-warn) 13%,var(--iv-panel-3))}
.iv-node[data-workflow-node-group=story] .iv-node-head .iv-ico{color:var(--iv-warn-text)}
.iv-node[data-workflow-node-group=input] .iv-node-head{background:color-mix(in srgb,var(--iv-acc) 11%,var(--iv-panel-3))}
.iv-node[data-workflow-node-group=finish] .iv-node-head{background:color-mix(in srgb,var(--iv-tx) 6%,var(--iv-panel-3))}
.iv-node[data-workflow-node-group=finish] .iv-node-head .iv-ico{color:var(--iv-tx2)}
/* 运行中的卡片头部让位给强调色：比组色更靠后，同优先级时以这条为准 */
.iv-node[data-workflow-node-run-status=running] .iv-node-head{background:color-mix(in srgb,var(--iv-acc) 20%,var(--iv-panel-3))}
.iv-node[data-workflow-node-run-status=running] .iv-node-head .iv-ico{color:var(--iv-acc-text)}
.iv-node-head .iv-ico{color:var(--iv-acc-text)}
.iv-node-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.iv-node-planned{margin-left:auto;display:inline-flex;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-micro);font-weight:var(--iv-fw-regular);
  color:var(--iv-tx3);white-space:nowrap}
/* B5：runnable 但本期不执行的节点——planned 是 warn 语义，两者不共用属性，避免污染 T3-2 契约 */
.iv-node-noexec{margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:var(--iv-sp-2);
  padding:0 4px;border:1px dashed color-mix(in srgb,var(--iv-warn) 38%,transparent);border-radius:var(--iv-r-pill);
  color:var(--iv-warn-text);font-size:var(--iv-fs-micro);line-height:13px;white-space:nowrap}
.iv-node-noexec+.iv-node-run{margin-left:var(--iv-sp-2)}
.iv-node-cached+.iv-node-noexec{margin-left:var(--iv-sp-2)}
.iv-node-body{padding:5px 8px;display:grid;gap:var(--iv-sp-1);font-size:var(--iv-fs-meta);color:var(--iv-tx2);overflow:hidden;text-overflow:ellipsis}
/* B4：节点运行状态徽章（卡片右上角的小圆点） */
.iv-node-run{margin-left:auto;display:grid;place-items:center;flex:none}
.iv-node-planned+.iv-node-run{margin-left:4px}
.iv-node-run .iv-dot{width:7px;height:7px}
.iv-node-run--running{color:var(--iv-acc-text)}
.iv-node-run--running .iv-dot{animation:iv-pulse 1.2s ease-in-out infinite}
.iv-node-run--succeeded{color:var(--iv-ok-text)}
.iv-node-run--failed{color:var(--iv-danger-text)}
.iv-node-run--cancelled,.iv-node-run--skipped{color:var(--iv-tx3)}
@media (prefers-reduced-motion:reduce){.iv-node-run--running .iv-dot{animation:none}}
/* B4：失败节点的错误开关 + 气泡（气泡要能溢出卡片，故卡片本身不裁切） */
.iv-node-err{margin-left:2px;width:16px;height:16px;display:grid;place-items:center;flex:none;padding:0;
  border:0;border-radius:var(--iv-r-xs);background:var(--iv-danger-soft);color:var(--iv-danger-text);cursor:pointer}
.iv-node-err:hover{background:color-mix(in srgb,var(--iv-danger) 22%,transparent)}
.iv-node-bubble{position:absolute;left:8px;right:8px;top:calc(100% + 5px);z-index:var(--iv-z-tip);
  background:var(--iv-surface);border:1px solid color-mix(in srgb,var(--iv-danger) 45%,transparent);
  border-radius:var(--iv-r);padding:5px 8px;font-size:var(--iv-fs-meta);line-height:1.45;color:var(--iv-danger-text);
  box-shadow:var(--iv-shadow-2);white-space:pre-wrap;word-break:break-all}
/* 卡片上的产出与缓存（对齐 ComfyUI 节点内的预览缩略图与 cached 标记） */
.iv-node-cached{margin-left:auto;flex:none;font-size:var(--iv-fs-micro);line-height:13px;padding:0 4px;border-radius:var(--iv-r-pill);
  color:var(--iv-tx3);border:1px solid var(--iv-line-2);white-space:nowrap}
.iv-node-cached+.iv-node-planned{margin-left:2px}
.iv-node-media{display:block;width:100%;padding:0;border:0;border-top:1px solid var(--iv-line);
  background:var(--iv-panel-2);cursor:pointer;position:relative;overflow:hidden}
/* 缩略图按产出自身的比例缩放，只封顶高度：定高 + cover 会把竖屏产物裁成一条横带 */
.iv-node-media img{display:block;width:100%;height:auto;max-height:160px;object-fit:contain;
  background:var(--iv-panel-3)}
.iv-node-media[data-workflow-node-media=video]{display:flex;align-items:center;gap:var(--iv-sp-3);height:34px;padding:0 8px;
  color:var(--iv-tx2);font:inherit;font-size:var(--iv-fs-micro);text-align:left}
.iv-node-media:hover{filter:brightness(1.04)}
.iv-node-media-play{display:grid;place-items:center;width:18px;height:18px;flex:none;border-radius:50%;
  background:var(--iv-acc-soft);color:var(--iv-acc-text)}
.iv-node-media-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* P1-5：视频产物的一键入轨入口，跟在缩略图下面，不与预览按钮抢命中区 */
.iv-node-timeline{display:flex;align-items:center;justify-content:center;gap:var(--iv-sp-2);width:100%;
  padding:3px 8px;border:0;border-top:1px solid var(--iv-line);background:var(--iv-panel-2);
  color:var(--iv-tx2);font:inherit;font-size:var(--iv-fs-micro);cursor:pointer}
.iv-node-timeline:hover{color:var(--iv-acc-text);background:var(--iv-acc-soft)}
/* 引用节点选中即完成：图片和视频都铺首帧缩略图，视频叠播放徽标而不是文件名条带 */
.iv-node .iv-node-media[data-workflow-node-ref-thumb=true]{display:block;height:96px;padding:0;background:var(--iv-monitor)}
.iv-node .iv-node-media[data-workflow-node-ref-thumb=true] img,
.iv-node .iv-node-media[data-workflow-node-ref-thumb=true] video{display:block;width:100%;height:96px;max-height:none;
  object-fit:contain;background:var(--iv-monitor)}
.iv-node .iv-node-media[data-workflow-node-ref-thumb=true] .iv-node-media-play{position:absolute;left:50%;top:50%;
  transform:translate(-50%,-50%);z-index:var(--iv-z-tip);background:var(--iv-acc);color:var(--iv-surface)}
/* 一镜一分镜节点：最终提示词像产物一样铺在卡片里，实时从输入属性合成 */
.iv-node-prompt{margin:0;padding:6px 8px;border-top:1px solid var(--iv-line);background:var(--iv-monitor);
  color:var(--iv-tx2);font:inherit;font-size:var(--iv-fs-micro);line-height:1.45;
  max-height:96px;overflow:hidden;white-space:pre-wrap;word-break:break-word}
/* 生成节点检视器：最终提示词预览卡（runner 执行读的同一份文本，改上游立即同步）
   底用面板色而非 monitor 深黑——这是文本块不是画面，深底深字在浅色主题下不可读。 */
.iv-wf-effective{margin-top:var(--iv-sp-3);border:1px solid var(--iv-line);border-radius:var(--iv-r-xs);background:var(--iv-panel-2)}
.iv-wf-effective-head{display:flex;align-items:center;padding:var(--iv-sp-2) var(--iv-sp-3);border-bottom:1px solid var(--iv-line)}
.iv-wf-effective-title{color:var(--iv-tx2);font-size:var(--iv-fs-micro)}
.iv-wf-effective-body{margin:0;padding:var(--iv-sp-2) var(--iv-sp-3);color:var(--iv-tx);font:inherit;
  font-size:var(--iv-fs-micro);line-height:1.5;max-height:160px;overflow:auto;
  white-space:pre-wrap;word-break:break-word;user-select:text}
/* 分镜检视器：属性按下游是图片还是视频激活 */
.iv-wf-shot-modes{display:flex;align-items:center;flex-wrap:wrap;gap:var(--iv-sp-2)}
.iv-wf-shot-modes .iv-chip{font-size:var(--iv-fs-micro);color:var(--iv-tx3)}
/* 端口按数据类型着色：拖线时一眼看出能不能接 */
.iv-node .iv-handle{width:9px;height:9px;border:2px solid var(--iv-panel);background:var(--iv-tx3)}
.iv-node .iv-handle--text{background:var(--iv-acc)}
.iv-node .iv-handle--image{background:var(--iv-ok)}
.iv-node .iv-handle--media{background:var(--iv-ok)}
.iv-node .iv-handle--asset{background:var(--iv-warn)}
.iv-node .iv-handle--resource{background:color-mix(in srgb,var(--iv-acc) 55%,var(--iv-warn))}
.iv-node .iv-handle:hover{background:var(--iv-acc)}
/* B4：画布工具栏分组分隔 */
.iv-toolbar-sep{width:1px;height:15px;background:var(--iv-line-2);flex:none;margin:0 3px}

/* ---- xyflow 主题覆盖（特异性高于官方样式表） ---- */
.iv-flow .react-flow{--xy-edge-stroke-default:color-mix(in srgb,var(--iv-tx) 45%,transparent);--xy-connectionline-stroke-default:var(--iv-acc,#4d6bfe);
  --xy-edge-stroke-selected-default:var(--iv-acc,#4d6bfe);--xy-edge-stroke-width-default:1.5;--xy-background-pattern-dots-color-default:var(--iv-line-2,#555);
  --xy-controls-button-background-color-default:var(--iv-panel,#fefefe);
  --xy-controls-button-background-color-hover-default:var(--iv-panel-3,#f4f4f4);
  --xy-controls-button-color-default:var(--iv-tx2,inherit);
  --xy-controls-button-border-color-default:var(--iv-line,#eee)}
.iv-flow .react-flow .react-flow__handle{width:9px;height:9px;background:var(--iv-acc,#4d6bfe);
  border:2px solid var(--iv-panel,#fff)}
.iv-flow .react-flow__controls{box-shadow:var(--iv-shadow-2);
  border-radius:var(--iv-r);overflow:hidden;border:1px solid var(--iv-line)}
.iv-flow .react-flow__attribution{background:transparent;color:var(--iv-tx3)}
.iv-flow .react-flow__attribution a{color:var(--iv-tx3)}
/* B7：窄档（面板 <768px）紧凑排版——右栏被拖窄时也要生效，所以用
   @container iv-panel（查 .iv 自身宽度）而不是整窗 @media（查视口宽度）。
   容器查询只能命中容器的后代、命中不了容器自身：原先那条
   .iv{padding:6px;font-size:var(--iv-fs-body)} 搬进来不会生效，故不保留；
   字号/根 padding 由 modern-theme 的 --iv-fs-root 与 .iv 基础规则负责。 */
@container iv-panel (max-width:768px){
.iv-top{padding:6px 8px;gap:var(--iv-sp-3)}
.iv-pane-head{padding:6px 8px}
.iv-create{padding:10px}
.iv-steps{flex-wrap:wrap}
.iv-toolbar{flex-wrap:wrap}
}
/* B-9 融合生图 / 提取提示词 / 技能库 */
.iv-fusion-head{display:flex;align-items:center;gap:var(--iv-sp-4);flex-wrap:wrap;justify-content:space-between}
.iv-fusion-group{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-skill-bar{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;justify-content:space-between}
.iv-skill-tabs{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
/* 技能库在展示列（窄栏）里：行内名称与操作按钮放不下时换行，不做横向滚动 */
.iv-skill-library{min-width:0}
.iv-skill-library .iv-prompt-row{flex-wrap:wrap;row-gap:var(--iv-sp-2)}
.iv-prompt-lib{display:flex;flex-direction:column;gap:var(--iv-sp-2)}
.iv-prompt-row{display:flex;align-items:center;gap:var(--iv-sp-3);padding:3px 0;border-top:1px solid var(--iv-line)}
.iv-prompt-row .iv-ellipsis{flex:1;min-width:0}
/* 提示词库：列表 + 搜索/分类 + 放大编辑窗（2026-12-02） */
.iv-prompt-library{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0}
.iv-prompt-library-bar{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
.iv-prompt-library-bar .iv-input{flex:1;min-width:120px}
.iv-prompt-library-list{gap:0}
.iv-prompt-library-row{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;padding:3px 0;border-top:1px solid var(--iv-line)}
/* 文本按钮必须自身是 flex 容器：行内 .iv-ellipsis 不吃 text-overflow，长提示词会溢出盖住后面的徽章 */
.iv-prompt-library-text{display:flex;align-items:center;flex:1 1 120px;min-width:0;text-align:left;padding:2px 0;border:0;background:none;color:var(--iv-tx);font:inherit;cursor:pointer}
.iv-prompt-library-text .iv-ellipsis{flex:1;min-width:0}
.iv-prompt-library-row > .iv-chip,.iv-prompt-library-row > .iv-row-actions{flex:none}
.iv-prompt-library-text:hover{color:var(--iv-acc-text)}
.iv-prompt-library-mask{position:fixed;inset:0;z-index:var(--iv-z-overlay);display:grid;place-items:center;padding:16px;background:color-mix(in srgb,var(--iv-tx) 22%,transparent);-webkit-app-region:no-drag}
.iv-prompt-library-dialog{width:min(560px,100%);max-height:min(80vh,720px);overflow:auto;padding:14px;display:flex;flex-direction:column;gap:var(--iv-sp-2);border:1px solid var(--iv-line);border-radius:var(--iv-r-lg);background:var(--iv-surface);box-shadow:0 12px 30px color-mix(in srgb,var(--iv-tx) 18%,transparent);color:var(--iv-tx)}
.iv-prompt-library-dialog--confirm{width:min(420px,100%)}
.iv-prompt-library-dialog-actions{display:flex;justify-content:flex-end;gap:var(--iv-sp-2);flex:none}
/* B-11 素材库体检 */
.iv-health{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-height:0}
.iv-health-tabs{flex:none}
.iv-health-body{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-height:0;overflow:auto}
.iv-size-list,.iv-dupes-list,.iv-stats-list{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-height:0;overflow:auto}
.iv-size-summary{flex:none}
.iv-size-row,.iv-stats-row{display:flex;align-items:center;gap:var(--iv-sp-3);padding:2px 0;border-top:1px solid var(--iv-line)}
.iv-size-row:first-of-type,.iv-stats-row:first-of-type{border-top:0}
.iv-size-name{flex:1;min-width:0}
.iv-size-bytes{flex:none;font-family:var(--iv-mono);font-size:var(--iv-fs-meta);color:var(--iv-tx3)}
.iv-dupes-group{display:flex;flex-direction:column;gap:var(--iv-sp-1);padding:4px 0;border-top:1px solid var(--iv-line)}
.iv-dupes-group-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-dupes-item{display:flex;align-items:center;gap:var(--iv-sp-3);padding:1px 0 1px 10px;font-size:var(--iv-fs-body);color:var(--iv-tx2)}
.iv-dupes-item.keep{color:var(--iv-tx)}
.iv-stats-row{flex-direction:column;align-items:flex-start;gap:var(--iv-sp-1)}
.iv-stats-name{max-width:100%;font-size:var(--iv-fs-body)}
.iv-stats-facts{display:flex;gap:var(--iv-sp-4);flex-wrap:wrap;font-size:var(--iv-fs-meta)}
/* B-13 时间轴逐段预览 */
.iv-seg-wrap{flex-wrap:wrap}
.iv-seg-preview{display:flex;flex-direction:column;gap:var(--iv-sp-3);width:100%;min-width:0}
.iv-seg-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-seg-video{width:100%;max-height:150px;border-radius:var(--iv-r);background:var(--iv-monitor)}
.iv-seg-bar{display:flex;gap:var(--iv-sp-1);width:100%;min-width:0}
.iv-seg-cell{flex:1 1 0;min-width:6px;height:16px;padding:0;border:1px solid var(--iv-line);border-radius:var(--iv-r-xs);
background:var(--iv-panel-3);cursor:pointer}
.iv-seg-cell.on{border-color:var(--iv-acc);background:var(--iv-acc-soft)}
.iv-seg-cell:focus-visible{outline:2px solid var(--iv-acc);outline-offset:1px}
/* B-15 分镜工坊：剧本输入 + 可编辑镜头表 */
.iv-sb-head{display:flex;align-items:center;gap:var(--iv-sp-4);flex-wrap:wrap;justify-content:flex-start}
/* 头部工具块沿用 iv-row 的块样式；已保存状态继续贴最右 */
.iv-sb-head-actions{flex:0 1 auto;min-width:0}
.iv-sb-head-save{margin-left:auto}
/* 分段标题独占一行；开始分段/新建分段已移到上方技能选择框的右下 */
.iv-sb-segment-head{flex-basis:100%;margin-top:var(--iv-sp-5)}
.iv-sb-count{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap;align-items:center}
/* 文本模型 / 分段技能 / 分段按钮一行，按钮贴最右 */
.iv-sb-selector-row{flex-wrap:nowrap;align-items:flex-end}
.iv-sb-selector-row>.iv-sb-field{flex:1 1 0;min-width:0}
.iv-sb-selector-actions{flex:none;justify-content:flex-end;align-self:flex-end}
/* 分段与分镜都按「一块一行」纵向铺开，不并排挤占宽度 */
.iv-sb-list{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-height:0}
.iv-sb-list>.iv-sb-shot{width:100%}
/* 导演3：节奏分布条 + 分镜标题行的节奏标记下拉 */
.iv-rhythm-strip{display:flex;flex-direction:column;gap:var(--iv-sp-1);padding:7px 10px;margin-bottom:var(--iv-sp-2);
  border:1px solid var(--iv-line-2);border-radius:var(--iv-r);background:var(--iv-panel-2)}
.iv-rhythm-strip-head{display:flex;align-items:center;gap:var(--iv-sp-3)}
.iv-rhythm-strip-head .iv-meta{margin-left:auto}
.iv-rhythm-cells{display:flex;flex-wrap:wrap;gap:var(--iv-sp-1)}
.iv-rhythm-cell{display:grid;place-items:center;min-width:22px;height:22px;padding:0 5px;border-radius:var(--iv-r-sm);
  font-size:var(--iv-fs-meta);background:var(--iv-panel-3);color:var(--iv-tx3);border:1px solid var(--iv-line-2)}
.iv-rhythm-cell--hook{background:color-mix(in srgb,var(--iv-danger) 18%,transparent);color:var(--iv-danger-text);border-color:var(--iv-danger)}
.iv-rhythm-cell--suspense{background:color-mix(in srgb,var(--iv-warn,var(--iv-acc)) 18%,transparent);color:var(--iv-warn-text,var(--iv-acc-text));border-color:color-mix(in srgb,var(--iv-warn,var(--iv-acc)) 50%,transparent)}
.iv-rhythm-cell--twist{background:var(--iv-acc-soft);color:var(--iv-acc-text);border-color:var(--iv-acc)}
.iv-rhythm-cell--close{background:color-mix(in srgb,var(--iv-ok,var(--iv-acc)) 18%,transparent);color:var(--iv-ok-text,var(--iv-acc-text));border-color:color-mix(in srgb,var(--iv-ok,var(--iv-acc)) 50%,transparent)}
.iv-rhythm-warn{font-size:var(--iv-fs-micro);color:var(--iv-warn-text,var(--iv-danger-text))}
.iv-shot-beat{display:inline-flex;align-items:center}
.iv-shot-beat .iv-input{width:82px;padding:2px 4px;font:inherit;font-size:var(--iv-fs-meta)}
/* P0-3 逐行配音：一行一格，状态靠左侧色条 + chip 双重表达（不只靠颜色，色弱也能分辨） */
.iv-dub-body{display:grid;gap:var(--iv-sp-3)}
.iv-dub-toolbar{display:flex;align-items:flex-end;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-dub-global-voice{flex:0 1 180px}
.iv-dub-lines{display:grid;gap:var(--iv-sp-2);margin:0;padding:0;list-style:none}
.iv-dub-line{display:grid;gap:var(--iv-sp-1);padding:var(--iv-sp-2) var(--iv-sp-3);
  border:1px solid var(--iv-line);border-left:3px solid var(--iv-line);
  border-radius:var(--iv-r);background:var(--iv-panel)}
.iv-dub-line--pending{border-left-color:var(--iv-tx3)}
.iv-dub-line--running{border-left-color:var(--iv-acc)}
.iv-dub-line--done{border-left-color:var(--iv-ok)}
.iv-dub-line--failed{border-left-color:var(--iv-danger)}
.iv-dub-line-head{display:flex;align-items:baseline;gap:var(--iv-sp-2);min-width:0}
.iv-dub-index{display:grid;place-items:center;min-width:20px;height:20px;border-radius:var(--iv-r-pill);
  background:var(--iv-acc-soft);color:var(--iv-acc-text);font-size:var(--iv-fs-micro);flex:0 0 auto}
.iv-dub-text{flex:1 1 auto;min-width:0;font-size:var(--iv-fs-body);overflow-wrap:anywhere}
.iv-dub-chip{flex:0 0 auto}
.iv-dub-chip--done{color:var(--iv-ok-text);border-color:color-mix(in srgb,var(--iv-ok) 45%,transparent)}
.iv-dub-chip--failed{color:var(--iv-danger-text);border-color:color-mix(in srgb,var(--iv-danger) 45%,transparent)}
.iv-dub-line-meta{display:flex;align-items:baseline;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-dub-warn{color:var(--iv-warn-text)}
.iv-dub-line-error{display:flex;align-items:flex-start;gap:var(--iv-sp-2);flex-wrap:wrap;
  padding:var(--iv-sp-2);border-radius:var(--iv-r-xs);background:var(--iv-danger-soft);
  color:var(--iv-danger-text);font-size:var(--iv-fs-micro)}
.iv-dub-line-error span{flex:1 1 160px;min-width:0;overflow-wrap:anywhere}
.iv-dub-line-audio{display:grid;gap:var(--iv-sp-1)}
.iv-dub-line-audio audio{width:100%}
.iv-dub-actions{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
.iv-sb-shot{display:block;padding:6px;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel)}
/* 集 / 段 / 镜三级边界（2026-12-16）：段镜此前共用 .iv-sb-shot 的 13% 淡描边，
   三层叠在一起看不出层级。逐层加深描边 + 每级一个辨识锚点：集=外框+头部底线，
   段=蓝色左色条+抬升面，镜=中性描边+序号圆点。深浅主题都走令牌。 */
.iv-sb[data-episode-workspace]{border:1px solid var(--iv-line-2);border-radius:var(--iv-r-lg);background:var(--iv-surface);padding:var(--iv-sp-3)}
.iv-sb-head[data-episode-status]{padding-bottom:var(--iv-sp-3);margin-bottom:var(--iv-sp-3);border-bottom:1px solid var(--iv-line-2)}
.iv-sb-shot[data-segment]{border:1px solid var(--iv-line-2);border-left:3px solid var(--iv-acc);border-radius:var(--iv-r);background:var(--iv-panel-2);padding:var(--iv-sp-4)}
.iv-sb-shot[data-shot]{border:1px solid var(--iv-line-2);border-radius:var(--iv-r);background:var(--iv-panel);padding:var(--iv-sp-3)}
/* 分集表合并块内：建集工具与本集编剧卡之间的一道分隔，替代原来第二个「分集表」折叠块 */
.iv-outline-card-split{margin-top:var(--iv-sp-4);padding-top:var(--iv-sp-4);border-top:1px solid var(--iv-line-2)}
.iv-sb-shot-index{display:grid;place-items:center;min-width:26px;height:26px;border-radius:50%;background:var(--iv-acc-soft);color:var(--iv-acc-text);font-size:var(--iv-fs-body);font-weight:var(--iv-fw-medium)}
.iv-sb-shot-body{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0}
/* 镜头提示词与引用列：有引用时右列展开，提示词区自动收缩 */
.iv-shot-prompt-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--iv-sp-2);align-items:start}
.iv-shot-prompt-row--with-refs{grid-template-columns:minmax(0,1fr) clamp(240px,42%,520px)}
.iv-shot-prompt-main{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0}
/* 提示词 label 在纵向 flex 里不能被 flex-basis 撑高，否则输入框与模型行之间空一大块 */
.iv-shot-prompt-main>.iv-sb-field{flex:0 0 auto}
/* 工具行紧贴所属提示词；下一组提示词前留更清晰的间隔 */
.iv-shot-prompt-main>.iv-shot-tool-row+.iv-sb-field{margin-top:var(--iv-sp-2)}
/* 分镜提示词固定 2 行，不需要通用 textarea 的 84px 最小高度 */
.iv-shot-prompt-main textarea.iv-input{min-height:56px}
/* 分镜的模型标签 + 下拉 + 生成按钮：同一行且紧贴提示词框，标签不再单独占一行 */
.iv-shot-tool-row{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;min-width:0}
.iv-shot-tool-row .iv-meta{flex:none}
.iv-shot-tool-row .iv-input{flex:0 1 150px;width:auto}
.iv-sb-row{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap;align-items:flex-end}
.iv-sb-field{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0;flex:1 1 150px}
/* 纵向容器里 flex-basis 落在高度轴上：卡片直挂的字段会被撑到 150px 高，
   没引用的分段因此留出一大片空白。卡内字段按内容高度排，引用随条目自然长高。 */
.iv-sb-shot-body>.iv-sb-field{flex:0 0 auto}
/* 分段元信息行：秒数 / 生图模型 / 生视频模型 / 导演 Skill 压成一行，紧贴提示词 */
.iv-sb-seg-meta{display:flex;flex-wrap:wrap;gap:var(--iv-sp-3) var(--iv-sp-4);align-items:flex-end}
.iv-sb-seg-meta>.iv-sb-field{flex:0 0 auto}
.iv-sb-field .iv-input{width:100%}
.iv-sb-actions{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap;justify-content:flex-end}
/* disabled 按钮不触发原生 hover，禁用原因挂这一层包装上；inline-flex 保持按钮尺寸与对齐 */
.iv-tip-wrap{display:inline-flex;max-width:100%}
.iv-tip-wrap:has(> button:disabled){cursor:not-allowed}
/* 生成队列行（P2-1）：在跑 / 排队 / 完成数 + 全部取消 + 重试失败。刻意不做进度条——
   宿主不给百分比，画一条假进度比不画更糟。 */
.iv-sb-queue{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;justify-content:flex-end;margin:0}
.iv-sb-queue>.iv-meta{color:var(--iv-tx3)}
/* provider 回执（P2-1）：与计数同样式但更弱一级，靠 title 给出降级说明 */
.iv-sb-queue-runs{font-variant-numeric:tabular-nums}
/* 分镜表（LiblibTV 结构化字段）：默认仍是卡片，表格只是可切换的叠加视图 */
.iv-shot-view-row{display:flex;gap:var(--iv-sp-2);justify-content:flex-end;flex-wrap:wrap}
.iv-shot-details{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0;padding-top:var(--iv-sp-2);border-top:1px solid var(--iv-line)}
.iv-shot-meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:var(--iv-sp-2)}
.iv-shot-meta-grid .iv-input{min-height:26px}
.iv-shot-prompt-tools{flex-wrap:wrap}
.iv-sb-table-wrap{overflow-x:auto;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel)}
.iv-sb-table{width:100%;border-collapse:collapse;font-size:var(--iv-fs-body);min-width:1080px}
.iv-sb-table th,.iv-sb-table td{padding:var(--iv-sp-2);border-bottom:1px solid var(--iv-line);vertical-align:top;text-align:left;min-width:92px}
.iv-sb-table th{position:sticky;top:0;background:var(--iv-panel);color:var(--iv-tx3);font-weight:var(--iv-fw-medium)}
.iv-sb-table td .iv-input{width:100%;min-width:88px}
.iv-sb-table .iv-sb-table-num{max-width:76px}
.iv-sb-table-prompt{min-height:52px;resize:vertical}
.iv-shot-table-actions{flex-wrap:nowrap;gap:var(--iv-sp-1)}
/* 分段卡：标题行动作簇、折叠预览、引用选择面板 */
.iv-sb-seg-head{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;min-width:0}
/* 分段标题按钮必须能收缩：长提示词交给省略号，hover 底色和操作簇不得越出卡片边界 */
.iv-sb-seg-head-main{display:flex;align-items:center;gap:var(--iv-sp-3);flex:1 1 0;min-width:0;max-width:100%;
  overflow:hidden;text-align:left;padding:0 var(--iv-sp-2);border:0;background:transparent;color:inherit;font:inherit}
.iv-sb-seg-head-main>.iv-micro,.iv-sb-seg-head-main>.iv-sc-sum{flex:none}
.iv-sb-seg-head-main>.iv-sc-sum-text{flex:1 1 auto;min-width:0}
.iv-sb-seg-head--clickable{cursor:pointer}
.iv-sb-seg-head--clickable:hover .iv-micro{color:var(--iv-tx)}
.iv-sb-seg-head--clickable:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px;border-radius:var(--iv-r-xs)}
.iv-sb-seg-actions{flex:none;margin-left:auto;display:flex;align-items:center;gap:var(--iv-sp-2)}
/* 镜头标题：秒数标签放到输入框后面，省掉一整行；操作簇贴引用按钮上方 */
.iv-shot-duration{display:inline-flex;align-items:center;gap:var(--iv-sp-2)}
.iv-shot-duration .iv-input{width:64px;flex:0 0 64px}
/* P0-4 take 选择：和无 take 的镜头保持同一标题行高度 */
.iv-shot-take{display:inline-flex;align-items:center;gap:var(--iv-sp-1);white-space:nowrap}
.iv-shot-take .iv-input{width:76px;flex:0 0 76px;padding:2px 4px;font:inherit}
.iv-shot-actions{flex-wrap:nowrap}
/* P1-1/P1-4 角色一致性字段与自动关联建议：紧凑网格，不撑破角色卡 */
.iv-role-views{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0}
.iv-role-views .iv-input{min-width:0;width:100%}
.iv-role-consistency{color:var(--iv-tx2);line-height:1.4}
.iv-ref-suggest{display:flex;flex-wrap:wrap;align-items:center;gap:var(--iv-sp-1)}
/* 建议 chip 允许折行：窄列下 nowrap 会把中文挤成竖排，这里改为自然换行 */
.iv-ref-suggest .iv-chip{white-space:normal;min-width:0;max-width:100%;height:auto;line-height:1.4;text-align:left}
.iv-seg-peek{font-size:var(--iv-fs-meta);color:var(--iv-tx2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 100%}
.iv-dur-row{display:flex;align-items:center;gap:var(--iv-sp-2)}
.iv-dur-row .iv-input{width:56px;flex:0 0 56px}
.iv-ref-row{display:flex;gap:var(--iv-sp-2);align-items:center;flex-wrap:wrap}
/* 引用列表占满所在栏：名称靠左、中间留白（长名字可展开）、删除按钮贴右缘无残留空隙 */
.iv-ref-row .iv-ref-list{flex:1 1 auto;min-width:0}
.iv-ref-chip{padding:0}
.iv-ref-chip .iv-ref-name{flex:1 1 auto}
.iv-ref-chip > .iv-ellipsis{flex:1 1 auto}
.iv-ref-chip .iv-ellipsis{max-width:none}
/* 引用按资源类型分节：角色/场景/服装/道具/其他，空节不渲染 */
.iv-ref-list>.iv-ref-group{display:block;width:100%;padding:0}
.iv-ref-group-title{display:block;margin-bottom:2px;font-size:var(--iv-fs-micro);color:var(--iv-tx3);letter-spacing:.04em}
.iv-ref-group-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--iv-sp-1)}
.iv-ref-hint{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.iv-ref-pop{position:relative;display:inline-flex;margin-left:auto}
.iv-ref-pop .iv-pop-panel{width:min(320px,80vw);padding:8px}
.iv-ref-picker-search{width:100%;margin-bottom:var(--iv-sp-2)}
.iv-ref-picker-item{display:flex;width:100%;align-items:center;gap:var(--iv-sp-3);padding:4px 6px;border:1px solid transparent;border-radius:var(--iv-r-xs);background:none;color:var(--iv-tx1);font-size:var(--iv-fs-meta);text-align:left;cursor:pointer}
.iv-ref-picker-item:hover{background:var(--iv-panel-3);border-color:var(--iv-line)}
.iv-ref-picker-item:focus-visible{outline:2px solid var(--iv-acc);outline-offset:1px}
/* 引用行的「预览」眼睛按钮：可以不先引用就直接看画面 */
.iv-ref-picker-row{display:flex;align-items:center;gap:var(--iv-sp-1);min-width:0}
.iv-ref-picker-row .iv-ref-picker-item{flex:1 1 auto;min-width:0}
.iv-ref-picker-preview{flex:none;border-color:transparent;background:transparent;color:var(--iv-tx3)}
.iv-ref-picker-preview:hover:not(:disabled){border-color:var(--iv-line);background:var(--iv-acc-soft);color:var(--iv-acc-text)}
.iv-ref-name{display:inline-flex;align-items:center;min-width:0;max-width:160px;padding:0;border:0;background:none;
  color:inherit;font:inherit;text-align:left;cursor:pointer}
.iv-ref-name:hover .iv-ellipsis{color:var(--iv-acc-text);text-decoration:underline}
.iv-ref-name:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px}
.iv-studio-ref-preview{display:flex;flex:1 1 auto;align-items:center;gap:var(--iv-sp-3);min-width:0;padding:0;
  border:0;background:none;color:inherit;text-align:left;cursor:pointer}
.iv-studio-ref-preview:hover .iv-ellipsis{color:var(--iv-acc-text)}
.iv-studio-ref-preview:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px}
.iv-studio-url-link{text-decoration:none}
/* 缩略图：自动命名的文件单看名字分不出来，选择器里直接给画面 */
.iv-ref-picker-thumb{width:64px;height:44px;object-fit:contain;border-radius:var(--iv-r-xs);background:var(--iv-panel-3);flex:none;display:block}
/* 面板内的通用图片规则会覆盖上面这行，这里按同层级写回固定尺寸（首图不能糊成整行宽） */
.iv-pane .iv-ref-picker-thumb{width:64px;height:44px}
.iv-ref-list{list-style:none;margin:var(--iv-sp-3) 0 0;padding:0;display:flex;flex-direction:column;gap:var(--iv-sp-3);max-height:280px;overflow-y:auto}
.iv-studio-ref-row{display:flex;align-items:center;gap:var(--iv-sp-5);padding:var(--iv-sp-3) var(--iv-sp-4);border:1px solid var(--iv-line);border-radius:var(--iv-r-sm);background:var(--iv-panel-2)}
.iv-studio-ref-row .iv-ellipsis{flex:1 1 auto}
.iv-ref-picker-meta{margin-left:auto;flex:none;color:var(--iv-tx3);font-size:var(--iv-fs-micro)}
.iv-ref-picker-empty{display:block;padding:var(--iv-sp-3) 0;color:var(--iv-tx3);font-size:var(--iv-fs-meta)}
/* 提取提示词：整页纵向铺开；直挂的孩子不能被 iv-sb-field 的 flex-basis 撑高 */
.iv-studio-slot{display:flex;flex-direction:column;min-width:0}
.iv-studio-slot[hidden]{display:none}
.iv-prompt-studio{display:flex;flex-direction:column;gap:var(--iv-sp-5);min-width:0}
.iv-prompt-studio>*{flex:0 0 auto}
.iv-studio-sources{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0}
/* 引用区头部：标题 / 计数 / 提示 / 添加按钮同一行，添加按钮贴右（引用列表在下方自然长高） */
.iv-studio-sources-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;min-width:0}
.iv-studio-sources-head .iv-ref-pop{margin-left:auto}
.iv-studio-actions{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
/* 草稿标题行：label / 字数 / 恢复 / 复制 / 清空，工具簇贴右 */
.iv-studio-field-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;min-width:0}
.iv-studio-field-tools{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap;margin-left:auto}
/* 库里提示词名本身是「载入草稿」按钮；「带入生成」仍单列，避免误跳页 */
.iv-studio-prompt-name{display:flex;flex:1 1 auto;min-width:0;padding:0;border:0;background:none;color:inherit;
  font:inherit;font-size:var(--iv-fs-body);text-align:left;cursor:pointer}
.iv-studio-prompt-name:hover .iv-ellipsis{color:var(--iv-acc-text);text-decoration:underline}
.iv-studio-prompt-name:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px}
.iv-studio-seg-row{display:flex;align-items:center;gap:var(--iv-sp-3);padding:2px 0;border-top:1px solid var(--iv-line);
  font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
.iv-studio-seg-row:first-child{border-top:0}
.iv-studio-seg-row .iv-ellipsis{flex:1;min-width:0}
/* 删除提示词后的撤销行：轻提示，不打断继续整理 */
.iv-studio-undo{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;margin-top:var(--iv-sp-3);
  padding:var(--iv-sp-3) var(--iv-sp-4);border:1px dashed var(--iv-line-2);border-radius:var(--iv-r-sm)}
.iv-studio-undo .iv-btn{margin-left:auto}
.iv-plan-row{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap;align-items:flex-end}
.iv-plan-field{display:flex;flex-direction:column;gap:var(--iv-sp-1);min-width:0;font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
.iv-plan-field .iv-input{width:88px}
/* P0-2 对话式计划卡：默认折叠，不抢「生成剧本」的主按钮层级 */
.iv-plan-details{border-top:1px solid var(--iv-line);margin-top:var(--iv-sp-3);padding-top:var(--iv-sp-3)}
.iv-plan-summary{cursor:pointer;color:var(--iv-tx2);font-size:var(--iv-fs-meta);padding:var(--iv-sp-1) 0}
.iv-plan-summary:hover{color:var(--iv-tx)}
.iv-plan-notes,.iv-plan-result,.iv-plan-runs{display:flex;flex-direction:column;gap:var(--iv-sp-1);margin-top:var(--iv-sp-3)}
.iv-plan-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--iv-sp-2);margin-top:var(--iv-sp-3)}
.iv-plan-fields .iv-plan-field .iv-input{width:100%}
.iv-plan-result{padding:var(--iv-sp-3);border:1px solid var(--iv-line);border-radius:var(--iv-r-sm);background:var(--iv-panel)}
.iv-plan-runs .iv-meta{display:flex;align-items:center;gap:var(--iv-sp-2)}
.iv-plan-run-actions{display:inline-flex;align-items:center;gap:var(--iv-sp-2)}
.iv-ico--down{transform:rotate(90deg)}
/* B-16 导出历史面板 */
.iv-exports{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-height:0}
.iv-exports-filter{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap;align-items:center}
.iv-exports-list{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-height:0;overflow:auto;scrollbar-gutter:stable}
.iv-exp-row{display:flex;flex-direction:column;gap:var(--iv-sp-2);padding:5px 6px;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel)}
.iv-exp-head{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-exp-facts{display:flex;gap:var(--iv-sp-5);flex-wrap:wrap;font-size:var(--iv-fs-meta);color:var(--iv-tx2);font-variant-numeric:tabular-nums}
.iv-exp-facts a{color:var(--iv-acc-text)}
/* 产物文件名即「在文件夹中显示」入口：做成链接样式的按钮，可键盘聚焦、有焦点环 */
.iv-exp-file{display:inline-flex;align-items:center;gap:var(--iv-sp-2);padding:0;border:0;background:none;font:inherit;color:var(--iv-acc-text);cursor:pointer;text-align:left}
.iv-exp-file:hover{text-decoration:underline}
.iv-exp-file:disabled{color:var(--iv-tx3);cursor:progress}
.iv-exp-file:focus-visible{outline:2px solid var(--iv-acc);outline-offset:2px;border-radius:var(--iv-r-sm)}
.iv-exp-note{color:var(--iv-warn-text)}
.iv-exp-actions{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap}
/* B-17 帮助浮层 */
.iv-help-mask{position:fixed;inset:0;z-index:var(--iv-z-overlay);display:grid;place-items:center;padding:16px;background:color-mix(in srgb,var(--iv-tx) 22%,transparent)}
.iv-help{display:flex;flex-direction:column;gap:var(--iv-sp-5);width:min(420px,100%);max-height:80vh;overflow:auto;scrollbar-gutter:stable;padding:14px;border:1px solid var(--iv-line-2);border-radius:var(--iv-r);background:var(--iv-surface);box-shadow:0 10px 32px color-mix(in srgb,var(--iv-tx) 26%,transparent)}
.iv-help h4{margin:0;font-size:var(--iv-fs-strong);color:var(--iv-tx)}
.iv-help-list{display:flex;flex-direction:column;gap:var(--iv-sp-2);margin:0;padding:0;list-style:none}
.iv-help-list li{display:flex;gap:var(--iv-sp-5);justify-content:space-between;font-size:var(--iv-fs-body);color:var(--iv-tx2)}
.iv-help-list b{color:var(--iv-tx);font-weight:var(--iv-fw-medium);text-align:right;font-variant-numeric:tabular-nums}
.iv-help-actions{display:flex;justify-content:flex-end}
/* 版本行：版本号 + 「检查更新」并排；有新版本时下方给出「去更新」与说明（L1）。 */
.iv-help-version{display:flex;align-items:center;justify-content:space-between;gap:var(--iv-sp-4)}
.iv-help-version .iv-meta{margin:0;font-variant-numeric:tabular-nums}
.iv-help-update{display:flex;align-items:center;gap:var(--iv-sp-3);flex-wrap:wrap;padding:8px 10px;border:1px solid color-mix(in srgb,var(--iv-acc) 38%,transparent);border-radius:var(--iv-r-sm);background:var(--iv-acc-soft)}
.iv-help-update p{margin:0;font-size:var(--iv-fs-body);color:var(--iv-tx)}
.iv-help-update b{font-variant-numeric:tabular-nums}
.iv-help-update .iv-meta{flex-basis:100%;color:var(--iv-tx3)}
/* 顶栏「有新版本」胶囊：和保存状态、健康状态同排，点开帮助看详情。 */
.iv-chip--update{cursor:pointer;border-color:color-mix(in srgb,var(--iv-acc) 45%,transparent);color:var(--iv-acc-text);background:var(--iv-acc-soft);font:inherit}
.iv-chip--update:hover{background:color-mix(in srgb,var(--iv-acc) 16%,transparent)}

/* ============ 连接弹层（账号登录 / 自带 Key） ============ */
.iv-connect{width:min(480px,100%)}
.iv-connect-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--iv-sp-4)}
.iv-connect-head h4{margin:0 0 var(--iv-sp-1)}
.iv-connect-head p{margin:0}
.iv-connect-tabs{display:flex;gap:var(--iv-sp-1);padding:3px;border-radius:var(--iv-r-sm);background:var(--iv-panel-2)}
.iv-connect-tabs .iv-modes-btn{flex:1;justify-content:center}
.iv-connect-body{display:flex;flex-direction:column;gap:var(--iv-sp-4)}
.iv-connect-field{display:flex;flex-direction:column;gap:var(--iv-sp-1);font-size:var(--iv-fs-body);color:var(--iv-tx3)}
.iv-connect-actions{display:flex;gap:var(--iv-sp-3)}
.iv-connect-status{display:flex;align-items:baseline;gap:var(--iv-sp-3);margin:0;font-size:var(--iv-fs-strong)}
.iv-connect-facts{display:grid;grid-template-columns:auto 1fr;gap:var(--iv-sp-1) var(--iv-sp-4);margin:0;font-size:var(--iv-fs-body)}
.iv-connect-facts dt{color:var(--iv-tx3)}
.iv-connect-facts dd{margin:0;color:var(--iv-tx);font-variant-numeric:tabular-nums}

/* ============ B-3 融合生图参数化 ============ */
.iv-param-row{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap;align-items:center}
.iv-param-row .iv-meta{flex:none}
.iv-chip--toggle{cursor:pointer;transition:background var(--iv-dur-2),border-color var(--iv-dur-2),color var(--iv-dur-2)}
.iv-chip--toggle:hover{border-color:var(--iv-acc);color:var(--iv-tx)}
.iv-chip--toggle.on{color:var(--iv-acc-text);border-color:color-mix(in srgb,var(--iv-acc) 45%,transparent);background:var(--iv-acc-soft)}
.iv-crop{display:grid;gap:var(--iv-sp-2)}
.iv-crop-fields{display:flex;gap:var(--iv-sp-4);flex-wrap:wrap;align-items:center}
.iv-crop-field{display:inline-flex;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-body);color:var(--iv-tx2)}
.iv-crop-field input{font:inherit}
.iv-meta--warn{color:var(--iv-warn-text)}
.iv-meta--err{color:var(--iv-danger-text)}

/* ============ B-4 续写开关 ============ */
.iv-check label{display:inline-flex;align-items:center;gap:var(--iv-sp-2)}

/* ============ B-5 多比例切片 ============ */
.iv-ratio-picks{display:flex;gap:var(--iv-sp-5);flex-wrap:wrap}
.iv-ratio-result{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap;align-items:center}

/* ============ B-6 模型能力卡 ============ */
/* 服务商目录：每种类型一个框，框内上方目录芯片、下方同类能力卡 */
.iv-text-models{display:flex;flex-direction:column;gap:var(--iv-sp-2);padding:var(--iv-sp-3);
  border:1px solid var(--iv-line);border-radius:var(--iv-r-sm);background:var(--iv-panel-2)}
.iv-text-model-group{display:flex;align-items:baseline;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-text-model-chips{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap;min-width:0}
.iv-text-model-chip{cursor:default}
.iv-card-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:var(--iv-sp-4)}
.iv-model-card{display:grid;align-content:start;gap:var(--iv-sp-2);padding:9px;border:1px solid var(--iv-line);border-radius:var(--iv-r);background:var(--iv-panel-2)}
.iv-model-card-head{display:flex;justify-content:space-between;align-items:center;gap:var(--iv-sp-3)}
.iv-model-card-name{font-weight:var(--iv-fw-medium);font-size:var(--iv-fs-strong);color:var(--iv-tx)}
.iv-model-card-kinds{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap}
.iv-model-card-row{display:flex;gap:var(--iv-sp-2);font-size:var(--iv-fs-body);color:var(--iv-tx2);align-items:baseline}
.iv-model-card-row>.iv-meta{flex-shrink:0;white-space:nowrap}
.iv-model-card-row>span:last-child{min-width:0}
/* 官方定价链接：带链图标的蓝色可点击文字，点击新窗直达服务商定价页 */
.iv-model-card-pricing-link{display:inline-flex;align-items:center;gap:var(--iv-sp-1);min-width:0;color:var(--iv-info);text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.iv-model-card-pricing-link:hover{opacity:.8}
/* 模型卡价格表：三列（分辨率 / 输出每秒 / 输入每秒），浅底圆角块，与卡片其它行区分开 */
.iv-model-card-pricing{display:grid;gap:var(--iv-sp-1);padding:6px 8px;border-radius:var(--iv-r);background:var(--iv-panel-3);font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
.iv-model-card-pricing-head,.iv-model-card-pricing-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:var(--iv-sp-2);align-items:center}
.iv-model-card-pricing-row--2{grid-template-columns:1fr auto}
.iv-model-card-pricing-head--2{grid-template-columns:1fr auto}
.iv-model-card-pricing-head{color:var(--iv-tx3);padding-bottom:var(--iv-sp-1);border-bottom:1px solid var(--iv-line)}
.iv-model-card-pricing-row{color:var(--iv-tx)}
.iv-model-card-pricing-row+.iv-model-card-pricing-row{border-top:1px solid var(--iv-line-2)}
/* 两列价格行：左档位、右金额，金额右对齐 */
.iv-model-card-pricing-row--2>span:last-child{text-align:right;font-variant-numeric:tabular-nums}
/* 图片价格表：按场景分组，组标题 + 两列明细 + 组间横线 */
.iv-model-card-image-pricing{gap:0}
.iv-model-card-image-group{display:grid;gap:var(--iv-sp-1)}
.iv-model-card-image-group--sep{margin-top:var(--iv-sp-2);padding-top:var(--iv-sp-2);border-top:1px solid var(--iv-line)}
.iv-model-card-image-group-title{color:var(--iv-tx3);font-weight:var(--iv-fw-medium);padding-bottom:var(--iv-sp-1)}
/* 估算说明括号文字：淡色小字、可换行，不随标题加粗 */
.iv-model-card-image-group-note{display:block;font-weight:var(--iv-fw-normal);color:var(--iv-tx3);font-size:var(--iv-fs-micro);line-height:1.4;white-space:normal}
/* 按「个」计价卡里的折合秒价小字 */
.iv-model-card-price-sub{color:var(--iv-tx3);font-size:var(--iv-fs-micro)}
/* 卡片等高时，特性标签行不被拉伸：align-items:flex-start + 标签不伸展 */
.iv-model-card-features{display:flex;align-items:flex-start;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-feature{display:inline-flex;align-items:center;align-self:flex-start;flex:0 0 auto;gap:var(--iv-sp-2);font-size:var(--iv-fs-meta);color:var(--iv-tx3);border:1px solid var(--iv-line-2);border-radius:var(--iv-r-pill);padding:1px 6px}
/* 语音价格表三列（计费项 / 价格 / 单位）：价格列右对齐、单位列左对齐 */
.iv-model-card-pricing-col-price{text-align:right;font-variant-numeric:tabular-nums}
.iv-feature.on{color:var(--iv-ok-text);border-color:color-mix(in srgb,var(--iv-ok) 35%,transparent);background:var(--iv-ok-soft)}
.iv-model-card-tips{font-size:var(--iv-fs-meta);color:var(--iv-tx2)}
.iv-model-card-tips ul{margin:2px 0 0;padding-left:16px}

/* ============ B-7 资源分类 + 重绘 ============ */
.iv-folder-bar{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap}
.iv-folder-list{display:grid;gap:var(--iv-sp-3)}
.iv-folder-row{display:grid;gap:var(--iv-sp-2);padding:6px;border:1px solid var(--iv-line-2);border-radius:var(--iv-r-lg);background:var(--iv-panel-2)}
.iv-folder-row-head{display:flex;gap:var(--iv-sp-3);align-items:center;flex-wrap:wrap}
.iv-folder-name{font-size:var(--iv-fs-strong);color:var(--iv-tx);font-weight:var(--iv-fw-medium)}
.iv-redraw-plan{display:grid;gap:var(--iv-sp-2);font-size:var(--iv-fs-body);color:var(--iv-tx2);padding-top:4px;border-top:1px dashed var(--iv-line-2)}

/* ============ B-18 手动挑选物料 ============ */
.iv-pick-list{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap}

/* P2-3 L2-E 项目云同步：提交/拉取 + 冲突三选一 + 只读差异面板（2026-12-11） */
.iv-sync{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0}
.iv-sync-bar{display:flex;align-items:center;gap:var(--iv-sp-2);flex-wrap:wrap}
.iv-sync-bar .iv-input{flex:1;min-width:120px}
.iv-sync-list{display:flex;flex-direction:column;gap:0;min-width:0}
.iv-sync-row{display:flex;align-items:center;gap:var(--iv-sp-3);padding:2px 0;border-top:1px solid var(--iv-line);font-size:var(--iv-fs-meta)}
.iv-sync-row:first-of-type{border-top:0}
.iv-sync-row .iv-ellipsis{flex:1;min-width:0}
/* 历史版本行可选：选中后「拉取为副本」导入该版本（2026-12-28） */
.iv-sync-row--pick{width:100%;background:transparent;border-left:0;border-right:0;border-bottom:0;
  color:inherit;font:inherit;text-align:left;cursor:pointer}
.iv-sync-row--pick:hover{background:var(--iv-panel-3)}
.iv-sync-row--pick[aria-pressed="true"]{background:var(--iv-panel-3);color:var(--iv-accent,var(--iv-tx))}
.iv-sync-conflict{display:flex;flex-direction:column;gap:var(--iv-sp-2);padding:var(--iv-sp-3);
  border:1px solid var(--iv-warn,var(--iv-line));border-radius:var(--iv-r-lg);background:var(--iv-panel-3)}
.iv-sync-conflict-head{display:flex;align-items:center;gap:var(--iv-sp-2);font-size:var(--iv-fs-body);color:var(--iv-tx)}
.iv-sync-conflict-head .iv-btn{margin-left:auto}
.iv-sync-conflict-cols{display:flex;gap:var(--iv-sp-3);flex-wrap:wrap}
.iv-sync-conflict-col{flex:1;min-width:130px;display:flex;flex-direction:column;gap:var(--iv-sp-1);
  padding:var(--iv-sp-2);border-radius:var(--iv-r-sm);background:var(--iv-panel)}
.iv-sync-conflict-actions{display:flex;gap:var(--iv-sp-2);flex-wrap:wrap;justify-content:flex-end}
.iv-sync-diff{max-height:220px;overflow:auto;border:1px solid var(--iv-line);border-radius:var(--iv-r-sm);background:var(--iv-panel)}
.iv-sync-diff-table{width:100%;border-collapse:collapse;font-size:var(--iv-fs-micro);font-family:var(--iv-mono)}
.iv-sync-diff-table th{position:sticky;top:0;z-index:var(--iv-z-sticky);text-align:left;padding:2px 6px;
  background:var(--iv-panel-3);color:var(--iv-tx3);font-weight:var(--iv-fw-bold)}
.iv-sync-diff-table td{padding:2px 6px;border-top:1px solid var(--iv-line);color:var(--iv-tx2);word-break:break-all}
.iv-sync-diff-table td:first-child{color:var(--iv-tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}
/* P2-4 L3-A 云端成片：上传列表与云端条目的分块（2026-12-11.2） */
.iv-sync-media{display:flex;flex-direction:column;gap:var(--iv-sp-2);min-width:0;
  padding-top:var(--iv-sp-3);border-top:1px solid var(--iv-line)}
`

/**
 * 注入工作台样式表（只注入一次；模块加载器不处理 CSS 文件）。
 * 与 `canvas-style.ts` 同机制：同一 <style> id 幂等。
 */
export function useWorkbenchStyle(): void {
  useEffect(() => {
    const existing = document.getElementById(WORKBENCH_STYLE_ID)
    const style = existing instanceof HTMLStyleElement ? existing : document.createElement('style')
    if (existing === null) {
      style.id = WORKBENCH_STYLE_ID
      document.head.append(style)
    }
    // 自愈：同一页面里可能残留上一个模块版本注入的样式表，内容不是当前这一份就覆盖。
    if (style.textContent !== WORKBENCH_STYLE) style.textContent = WORKBENCH_STYLE
    style.dataset.version = WORKBENCH_STYLE_VERSION
  }, [])
}
