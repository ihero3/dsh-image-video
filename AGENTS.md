# dsh-image-video 项目 Agent 指令

## 每次调用先加载项目 Skill（强制）

在本仓库开始任何工作前——包括只查问题、只改一行、只更新文档、只做提交/推送收尾——都必须先**完整读取**：

`.workbuddy/skills/dsh-image-video-dev/SKILL.md`

需要时再读 `.workbuddy/skills/dsh-image-video-dev/references/project-notes.md`。Skill 工具可用时用 Skill 工具加载；不可用或技能目录未列出时直接读取上述文件。不得用摘要或记忆代替完整加载；该 Skill 是本项目流程与口径的权威，每轮收尾按它自迭代。

## 每轮修改必须提交并推送（2026-12-25 用户要求）

- 每次修改完成后（含文档/测试/台账/skill 之外的必要收尾），立即 `git add` 本轮相关文件、commit，并 `git push` 当前分支到远端；不再等用户每轮额外提醒。
- 只暂存本轮相关文件；禁止用 `git add -A` 扫入 `videos/`、outputs、本地临时文件或无关脏改动。
- push 被拒时先 `git fetch origin`，再按业务逻辑集成远端改动；遇到冲突**自动解决**：对照双方语义保留两侧功能，参考 `docs/需求功能台账.md`、`docs/API-SURFACE.md`、测试与真机证据，解完跑 `pnpm run typecheck`、相关定向测试与全量测试，确认无回归后继续推送。
- 只有业务取舍无法从代码、契约、测试或真机证据判断时，才把具体风险与选项交给用户确认；不要停在冲突态等确认。
- 本地 `.workbuddy/` 被 `.gitignore` 忽略，其中 Skill 与记忆不入库；`AGENTS.md` 是它们的仓库入口。

## 收尾与验证

遵循 Skill 的「验证仪式」与「每次需求收尾」：更新 `docs/需求功能台账.md`、`CHANGELOG.md`、必要的 `docs/API-SURFACE.md`，并同步中英字典、测试与 Skill；不得跳过验证或伪造完成态。
