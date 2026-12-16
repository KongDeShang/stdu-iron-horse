# 铁大铁骑 · 设计定稿 v1.43

> 石家庄铁道大学校本部 · 写实校园 3D 摩托战术射击  
> 状态：可玩原型；V0.5 加入昼夜双主题、降低镜头、全校园分散布敌；V0.6 加入连续日照滑杆、命中反馈、接触阴影，并清理旧版残留配置；V0.7 加入爆头分区、擦弹/擦身而过、受击方向弧、敌人受击后仰，并重做铁骑-00 外观；V0.8 加入可点击的 3D 俯视全图；V0.9 整张地图替换为 STDU_Modular_V3 写实校园模型；V1.0 取消自瞄、限制备弹与自然回血，加入每节点狙击手与第三节点追击骑手；V1.1 加入 M4A1 3× 瞄准镜
>
> 阅读口径：V0.x–V1.24 各节是**历史变更记录**，其中数值为当时口径，保留原貌不回改；当前生效数值一律以 `src/config.js` 及本文档「操作与骑行 / 玩家与生命 / 红方佣兵 / 武器与成长」等规格段为准。

## V1.43 敌人开局就位、区域巡逻与难度下调

**问题前提**：玩家反馈两点——佣兵会「突然出现」，希望敌人从游戏开始就在场、并在一个范围内游走；当前难度偏高。此前敌人有三处中途生成：`_respawnAmbient()` 每 2.2 秒在玩家周围 45–120m 补充步枪手（上限 12 名）；进入节点区域时 `spawnReinforcements()` 在节点旁刷出一队增援和狙击手；撤离阶段 `spawnExtractionWave()` 再刷一波。未发现玩家的敌人只会原地站立，发现后追出很远。单名步枪手在 20m 处每秒期望伤害约 3.75。

**部署（`hostiles.js`）**：`reset(playerPos, { player })` 调用 `deployAll()` 一次性部署全部红方，之后场上不再出现新单位：`spawnDistributedAmbient()`（沿路线带的分散巡逻队）、`spawnStarterPatrol()`（校门内侧巡逻队，以玩家开局朝向定位）、每个节点的 `spawnGarrison()` 与 `spawnGarrisonSniper()`（狙击手占能俯瞰节点的位置）、`spawnReserve()`（追击骑手与指挥车停在 `POSTS` 指定的车位，状态 `dormant`）。数量取自 `config.js` 的 `DEPLOY / GARRISONS`，按难度 `spawnMul` 缩放。`game.js` 的节点触发改为 `alertArea(node, CFG.ALERT_RADIUS)` 加 `activateRiders()`，撤离阶段与检查点重试改为 `activate('command')` 加 `activateRiders()`；`_beginCampusMission()` 不再生成巡逻队，只解除停火。原来的 `spawnReinforcements()` 等方法保留给脚本和截图使用。

**区域巡逻**：每个单位带 `home`（岗位）、`patrolR`（游走半径）、`leashR`（追击半径）。`idle` 状态下 `_patrolUpdate()` 在 `patrolR` 内选可直达的点（`_pathClear()` 每 2m 采样），以 `CFG.PATROL_SPEED` 走过去，停留 1.4–4.2 秒；`_walkTo()` 在前方不可走时沿固定一侧贴墙绕行，卡住超过 1.2 秒则放弃该目标。`chase` 状态下 `_leftZone()` 判定离岗位超过 `leashR`，或 4 秒以上既无视线又超出射程 1.6 倍，转入新增的 `return` 状态走回岗位，途中再次发现玩家可重新接战。停火期（玩家在正门外）`update()` 只执行巡逻，不检测、不开火。

**待命单位**：`dormant` 状态下不检测、不移动，`damage()` / `ram()` / `stun()` 对其无效；`activate(kind)` 与 `activateRiders(count)` 把它们切换为追击状态。

**远距离射击**：`damage()` 在守军未警戒且带追击半径时调用 `alertArea(h.pos, 30)`；追到防区边界且距离仍超出射程时，`chase` 分支改为横向机动；步枪开火的噪音半径由 42m 调到 60m。

**难度**：`HOSTILE_KINDS` 各项命中率、伤害、发现距离下调，瞄准与射击间隔拉长；`_fireAtPlayer()` 的距离 / 车速惩罚系数由 0.0035 / 0.010 调到 0.0045 / 0.013，并乘以接战过渡系数 `(time - aggroAt) / 1.5`（下限 0.4）。`DIFFICULTIES` 中新兵伤害 ×0.6、噩梦伤害 ×1.2，命中率修正 −0.12 / +0.06。

**验证**：`probe_enemies`（开局 16 个单位就位；停火期 10 名巡逻单位全部移动且不出防区；靠近后警戒、驶离后回到岗位；节点触发只警戒不增兵；待命单位唤醒前免疫、唤醒后移动；30 秒后总数不变）、`probe_difficulty2`（驻军旁暴露 10 秒的掉血量：新兵 10–19，老兵 25–28，噩梦 24–64）、`probe_enemy_perf`（24 个单位同屏时每帧 9.1ms，全部隐藏 4.7ms）。`geom`、`smoke`、`verify-visuals`（0 报错）、`report`、`capture-final` 通过。

## V1.42 校徽与图标系统

- **资产**：原始校徽（474×474 WebP）存入 `assets/brand/stdu-emblem-source.webp`。运行时 `stdu-emblem.png` 用 4× 超采样圆形蒙版去掉白色方形四角，保留蓝红主体；`icon-192/512.png`、`apple-touch-icon.png` 为深蓝径向渐变方形图标（校徽占边长约 78%，落在 maskable 安全区）。`favicon.ico` 提供 16/32/48/64 尺寸，另出 16/32 PNG。
- **页面**：`index.html` 的 `.start-badge` 由内联占位 SVG 改为 `<img src="assets/brand/stdu-emblem.png" width="38" height="38" alt="石家庄铁道大学校徽">`；样式 `#start-screen.start .start-badge` 改为 38×38、蓝色微光，内部 `img` 采用 `object-fit: contain; border-radius: 50%`。
- **图标发现**：`<head>` 增加 `favicon.ico`、16/32 PNG、180 × 180 `apple-touch-icon` 与 `assets/brand/site.webmanifest`。manifest 的 `start_url` / `scope` 用 `../../` 指回站点根，图标路径相对 manifest 所在目录，应用名「铁大铁骑」、深色主题 #040912、横屏。
- **服务端**：`server.mjs` 增加 `.webmanifest` → `application/manifest+json; charset=utf-8`、`.ico`、`.webp` MIME；Nginx 示例为 manifest 单独 location 并禁止缓存，避免更新后仍用旧清单。
- **验证**：CDP 确认徽章图片 474×474 资源加载、显示 38×38；五档布局无横向溢出、首屏无滚动；manifest JSON 可解析；图标文件均生成；控制台 0 报错。

## V1.41 佣兵精简与全校区分散

- **数量预算**：`config.js` 中 `DEPLOY` 调整为 `starter:1 / field:6 / riders:1`，`GARRISONS` 调整为 west `[['runner',1]]`、library `[['elite',1]]`、canteen `[['runner',1]]`；`MAX_HOSTILES` 32→22。保持 `NODES[].snipers` 不变（1/2/1），指挥车仍为 1。三档难度在 `spawnMul` 0.75/1.0/1.3 下，场上总量由 22/24/31 降到 15/16/18；老兵难度降幅约 33%。`_scaleCount` 的最小值 1 与四舍五入规则保持原样。
- **全校区采样**：`hostiles.js` 的 `spawnDistributedAmbient()` 删除「距正门 60–230m、距三处节点 >55m」的走廊筛选，改为 `walkableCells` 全校过滤（仅排除玩家出生点 55m 内），再用既有 `_pickSpread()` 最远点采样。这样散兵覆盖校园外围，同时不改变节点/狙击手/待命单位的岗位。
- **文案**：西操场 `blurb/tacticLabel/radio` 与 1 名突击手 + 1 名狙击手的配置对齐。
- **验证**：用 CDP 在 recruit/veteran/nightmare 三个难度各读一次开局 `hostiles` 统计，得到 15/16/18；老兵 6 个散兵点位跨越约 931×521m，离出生点最近 121m；`geom`、`smoke`、`verify-visuals`、`report` 通过，0 控制台报错。

## V1.40 近战、撞杀与武器状态

- **状态提示**：`index.html` 在 `.crosshair-wrap` 内新增 `#weapon-state`（`b#weapon-state-title` / `small#weapon-state-sub` / `i.ws-bar > em#weapon-state-fill`）；`hud.js` 按 `s.overheat / s.reloading / ammo<=0 / s.mode / s.footWeapon` 计算 four-state，priority：刀 > 过热 > 换弹 > 空仓，样式类 `overheat / reloading / empty / knife`。game 侧在 `hud.update` 快照补 `overheat, overheatTimer, overheatTotal, mode, footWeapon`。
- **贴身命中**：`_raycastShot` 主判仍为准星射线；次级为从骑手出发的 3.2m 射线；仍空时调用 `_raycastPointBlankAssist`：`hasLineOfSight` 约束下，`d<0.85m` 或 `d<1.65m 且水平前向 dot>0.25` 直接容错；其余在 3.2m 内按 18° 锥角选最近目标。仅用于极近距离，不改变中远距离精确判定。
- **氮气**：`config.js` 的 `BOOST_REGEN` 由 0.20 改为 0.075；`bike.js` 仍保持「冲刺消耗 / 其他情况恢复」的原有逻辑。
- **撞杀**：`game.js` `_updateBikeRam(dt)` 在 `hostiles.update` 后运行，检查车速 ≥ `RAM_MIN_SPEED(5.5)`、方向 dot > 0.12、距离 ≤ `RAM_REACH + 0.38*scale`；`hostiles.js` `ram(h,speed,player)` 走正常 `damage(...,{source:'ram'})` 触发计分/掉落，再写入 `h.ram={t,dur,dist,height,startX,startZ,dirX,dirZ,yaw,spin}` 并设 `deadTimer=2.7`。死亡分支优先调用 `_updateRammed`：水平 ease-out、竖直抛物线、横滚 spin、落地回弹、`vis.rotation.x→0.48π` 侧躺；隐藏脚底阴影，最后 0.35s 下沉移除。`_handleKill` 的击杀来源映射加入 `ram`→「摩托撞击」。
- **下车与步战**：`bike.js` 新增 `mode('ride'|'foot') / footWeapon('rifle'|'knife') / parked`；独立站姿骨架 `_buildFootRig()`（克隆玩家模板 + 独立 mixer、`aim_idle/aim_run` 基础层、shoot/reload/hit 上半身叠加层）与 `footShadow`。下车时 `_syncVisual()` 摆正，记录 `parked={x,z,yaw}`，`_detachBikeVisual()` 保留世界变换把 `visual` 挂到 scene；玩家 root 侧移 0.95m、显示 foot、隐藏摩托阴影；上车反向恢复。`_updateFoot()` 使用鼠标转向 + WASD 相对朝向移动、Shift 快跑、`damp` 高响应加速度与 `CFG.FOOT_RADIUS` 碰撞，速度带出 `footSprinting`。`reset/teleport` 通过 `_restoreRideVisual()` 保证检查点/重开永远回到骑行态。游戏侧 G/Z 键在 `_updateWeapons` 消费，`_toggleDismount` 校验 `FOOT_DISMOUNT_MAX_SPEED` 与 `FOOT_REMOUNT_RADIUS`；下车时禁用 Q/X 并切回非瞄准。
- **战术刀**：`_toggleFootWeapon` 切武器（取消换弹）、`weaponView` 在刀模式隐藏；第一人称用独立 `knifeView` 跟随相机、按 `p.knifeKick` 做横斩位移；第三人称刀在 `_buildFootRig` 中以模型局部坐标放在右手高度。`_knifeAttack` 在 2.4m、58° 扇形内选最近且 LOS 可达目标，造成 100 伤害并击退/僵直，击杀走正常 `_handleKill`，来源映射为「战术刀」；`audio.js` 新增 `knife()/footstep()`。
- **验证**：CDP 实测 72 组贴身矩阵 ≤1.4m 全命中；步战步行/冲刺、Z 换刀、鼠标左键击杀、断点 G 二次上车、撞杀 1.78m 位移 + 1.49rad 侧躺、1s 氮气回充 0.07；界面 1280 宽下控制提示换行不溢出；`geom/smoke/verify-visuals/report` 通过，控制台 0 报错。

## V1.39 大厅参照重设计

**问题前提**：V1.36 解决了信息重复，但大厅仍是「左侧一列 + 右侧一卡」的旧结构，入口是带切角的按钮，背景被多段历史样式叠加的网格、暗角、扫描线和边角括号覆盖，校园镜头偏暗偏紫（游戏默认光影为黄昏）。用户提供两张大厅参考图：顶部信息栏、左侧大标题与橙色主按钮、右侧圆角信息卡（带图标的数据卡）、底部一排带编号与副标题的入口和一条键位栏，背景是明亮的白天校园。

**结构（`index.html`）**：`#start-screen` 改为四段。`header.start-top` 三列网格：`.start-brand`（`.start-badge` 校徽 SVG + 校区名 + `.start-status` 状态胶囊）、`.menu-film` 镜头切换胶囊（从绝对定位移入信息栏中央）、版本号。`.start-main`：左 `.start-copy`（`h1` / `.start-sub` / `.start-lead` / 难度选择 / `.start-actions` 仅含主按钮），右 `.start-brief.lobby-panel`。`.start-secondary` 从 `.start-actions` 移出，成为横跨内容宽度的独立一行；每个 `.action-tile` 内为 `.act-ico` + `.act-text`（`.act-head` 里是 `.act-no` 编号与 `.act-label`，下面是 `.act-sub` 副标题），带快捷键的入口保留右上角 `.act-key`。其后是 `.start-keys` 键位栏与页脚。按钮 ID、`#start-difficulty` 的角色与属性、两个信息标签页、`#menu-film-*` 均未改动。

**展示光照（`game.js`）**：新增 `_setLobbyLook(on)`。`enterMenu()` 在 `_applyDaylight()` 之后调用 `_setLobbyLook(true)`：把玩家当前的 `artPreset / daylight` 存入 `this._lobbyLook`，再按 `ART_PRESETS.noon` 应用，只改内存与画面。`startRun()` 开头调用 `_setLobbyLook(false)` 恢复（新手引导经 `startRun`）。玩家在大厅里主动操作时以玩家为准：`_setArtPreset()` 会清空 `_lobbyLook`；日照滑杆等直接改值的情况在恢复时检测「当前仍是正午」才还原。`_saveSettings()` 在展示光照生效期间写入存档前换回玩家自己的值，避免大厅画面污染存档。游戏内默认光影不变。

**入口占位（`main.js`）**：3DGS 实景层进入大厅后才开始后台载入，原先「实景航拍」入口在载入完成前是隐藏的，载入完成后才出现，入口行会从 4 个重排为 5 个。现在 `wantSplat && !splatRide` 时先给入口加 `is-loading`（半透明、不可点击、副标题显示「实景层载入中…」），载入成功后移除该类并启用；载入失败或环境不支持时改为 `hidden`。五个入口因此在整个过程中保持等宽。

**样式（`styles.css`「V1.39 大厅参照重设计」区块）**：所有选择器写作 `#start-screen.start`（两个 ID 级），高于样式表中其他大厅规则，因此本段独立生效、不依赖书写顺序；早期版本的 `::before / ::after` 装饰层（`.start::before`、`#start-screen::before/::after`、`.start-main::before/::after`、信息卡的两个伪元素、入口的计数器与下划线）在本段内统一关闭。设计变量：`--lobby-edge`（内容左右留白，宽屏居中）、`--lobby-panel`（卡片底色）、`--lobby-line`（描边）。背景为「左暗右透」的水平渐变加「上下收暗」的垂直渐变。响应式在本段内闭合：≤1180 缩小标题与信息卡；≤1024 入口每行 3 个；≤900 改为上下堆叠、信息卡通栏、入口每行 2 个；≤640 入口通栏。矮屏：高度 ≤820 时压缩留白与信息卡行距；高度 ≤680 时信息卡只保留第一段，保证数据卡不被入口行裁切。

**验证**：`lobby_clip` 探针在 1920×1080、1440×900、1366×768、1280×720、1024×768、1366×640 下读取到 `#start-screen` 无滚动、信息卡 `scrollHeight === clientHeight`、信息卡底边在入口行之上；`lobby_shots` 确认五个入口同行等宽、文字无截断，820×1180 为堆叠布局。`probe_lobby_light` 实测：进入大厅显示正午且存档仍为玩家设置；在大厅保存其他设置不改动存档里的光影；`startRun` 恢复；返回大厅再次显示正午；主动选择预设或拖动滑杆后保持玩家选择。`geom`、`smoke`、`verify-visuals`（0 报错）、`report`、`capture-final` 通过。

## V1.38 全场景配乐与音效补齐

- **主题调度**：`AudioEngine` 新增 `_theme` 与 `startMusic(theme='combat'|'lobby')`；切换时重置 `_step` / `_nextStepTime` 并按主题设置 BPM（战斗 108、大厅 82）。`_scheduleStep` 在 lobby 分支调用 `_scheduleLobby()`；`musicOn` 和定时器复用，不重复创建 interval。
- **大厅主题**：`_scheduleLobby()` 以 `roots=[50,45,46,48]` 循环 4 小节，小节头触发 `_pad` / `_bass`，加轻 kick、轻 hi-hat、隔拍 pluck 与 bar 中段 air noise；lobby 的 musicGain 目标高于战斗基础值（0.38），保持可听而非被枪声淹没。
- **游戏状态接入**：`_bindAudioUnlock()` 在首次 pointerdown / keydown 时解锁 AudioContext，并在 menu 启动 lobby；`_startLobbyMusic(delay)` 按状态白名单启动并校验状态（延迟用于胜负短乐句尾音）。`enterMenu`、`pause`、`openMap`、`startTour`、`startSplatTour`、失败与结算接 lobby；`startRun` / `resume` / `closeMap` 通过 `_startMusic()` 切回 combat。`openKeyGuide` 通过 pause() 同样得到大厅配乐。
- **新音效**：`audio.js` 新增 `victory()`、`defeat()`、`pauseCue()`、`resumeCue()`、`countdownTick(urgent)`、`enemyDown()`、`lockWarning()`；结算 / 失败分别调用 victory / defeat，撤离倒计时在 `_updateExtractWindow` 跨过整秒且 ≤10s 时逐秒触发，低血量/火力锁定沿用已有 HUD 管线并补双脉冲提示。
- **玩法音效补洞**：`_updateWeapons` 在空弹匣点击时按 0.24s 节流调用 `audio.empty()`，无备弹按 R 同样触发干击；`hostiles.js` 在 idle→chase 时 `_sound('growl')`，`damage()` 击杀时 `audio.enemyDown()`。
- **验证**：CDP 手势前 ctx=false；手势后 state=running、theme=lobby、musicOn=true；开始游戏 theme=combat、暂停 lobby、恢复 combat、全图 lobby、关闭全图 combat；失败 / 结算最终都切 lobby；新方法调用无异常；Analyser 采样到非零 RMS 大厅 / 战斗输出；完整回归通过。

## V1.37 难度选择与灌木碰撞补齐

- **难度选择标记**：`#start-difficulty` 位于 `start-lead` 与 `start-actions` 之间，含 `.sd-opt[data-difficulty]` 三个 `role="radio"` 按钮与 `#start-difficulty-desc`。`DIFFICULTIES` 增加 `desc` 字段，描述由配置驱动，UI 不重复维护数值。
- **脚本**：`_setDifficulty(id)` 更新 `settings.difficulty`、保存、`_applyDifficulty()` 并同步 UI；`_syncDifficultyUI()` 更新按钮 `.is-active` / `aria-checked` / roving `tabIndex`、说明与 `#set-difficulty` 下拉值，构造器的 `_syncSettingsUI()` 末尾也会调用。`_bindUI()` 绑定点击与方向键 / Home / End 切换；设置页下拉的 change 事件改为调用 `_setDifficulty()`，两处入口始终一致。
- **样式**：`#start-screen .start-difficulty` 使用分段控制条（深色玻璃底、切角、暖金 active 态、细边框和焦点环），说明文字是等宽小字；≤900px 说明换行，≤640px 按钮与字号收窄。
- **灌木碰撞**：`campus-v3.js` 的 `addMissingHedgeObstacles(staticMeta, positions, indices)` 扫描所有 `绿篱` 材质三角面（y 0.34–2.1m，单三角包围盒 ≤14m），复用 `tools/v3-import.mjs` 的 0.45m 栅格 / 行合并逻辑，只保留中心未被现有 AABB 覆盖的栅格，合并后 push 到 `CAMPUS.data.obstacles`（map.js 的 OBSTACLES 与其同一引用）。当前日志 `hedge collision fill · +2 boxes`；一教南侧矮篱两侧现在被阻挡，中央入口与道路保持净空。
- **验证**：CDP 点击 nightmare 后 settings / difficultyDef / 设置下拉 / aria-checked 同步为噩梦，方向键左切回老兵；1440×900、1764×960、1280×800 大厅 `scrollHeight === clientHeight`；`collidesGroundObstacle(-181,176.5,1,0.5) === 'obstacle'`、道路点返回 null；控制台 0 报错；回归测试通过。

## V1.36 大厅信息精简

**问题前提**：大厅在多个版本间持续叠加入口与说明，信息重复且层级不清——「学生自研 / 本部校区 / 持续完善中」三个标签合计出现在六处（顶部标签、左侧胶囊、左侧说明行、右侧状态灯、右侧标签、页脚）；键位提示有三层（主按钮 ENTER、次级入口 T/H、底部两行小字）；左侧在按钮前有 7 行文字（眉标、胶囊、标题、副标、说明、两行任务、装饰分隔）。用户反馈「太杂太乱」。

**取舍**：大厅只回答三件事——这是什么、现在做什么、还能做什么。保留一个主操作（发动引擎）、一组次级入口、一张信息卡（关于 / 任务简报）；重复信息直接从结构里删除，而不是继续用 `display:none` 叠覆盖层。

- **结构（`index.html`）**：左栏顺序为 `.start-pills`（学生自研 / 持续完善中）→ `h1` → `.start-sub` → `.start-lead`（一句任务）→ `.start-actions`（主按钮 + `.start-secondary`）→ `.start-keys`。删除 `.eyebrow`、`.start-purpose`、`.start-deck-head`、`.start-note` 与「本部校区」胶囊；主按钮移除 `.cta-copy small`。右侧关于页删除 `.lobby-about-head`（眉标 + `.lobby-status`）、`.lobby-tags` 与首段，保留 `h2` / 两段文案 / `.lobby-stats`。页脚只留一行署名。镜头条 `.menu-film` 删除 `.menu-film-dot`，`small` 文案改为「校园巡礼」。
- **不改动的契约**：所有按钮 ID（`btn-start / btn-tutorial / btn-tour / btn-splat-tour / btn-howto / btn-settings-start`）、`.lobby-tab` / `.lobby-tab-panel` / `lobby-panel-*`、`#menu-film-*`、`.film-step` 与 `game.js` 的绑定保持不变；`start-touch-note` 仅在触屏设备显示，保留。
- **样式分工**：`styles.css` 的「V1.36 大厅精简」区块以 `#start-screen` 前缀实现，且只保留仍然生效的规则——镜头条单行（`.menu-film-copy` 横向）、左栏文字节奏（`.start-pills` / `h1` 外边距 / `.start-sub` / `.start-lead`）、次级入口文字统一为中性色、`.start-keys kbd` 去边框去底色、信息卡宽度 `clamp(340px, 28vw, 410px)` 与正文 13px、页脚单行。标题字号、主按钮尺寸、次级入口的编号文字菜单网格与两栏间距由其后的大厅区块（「大厅电影感」「大厅布局重排」）定义：它们在样式表中位于本区块之后，层叠上优先生效，因此本区块初版里重复的布局声明已删除。页脚只剩一行后，在 ≤900px 需覆盖旧的「隐藏末项」规则以保留署名。
- **并行修改同一界面时的约定**：两个会话同时调整大厅时，以样式表中后写入的区块为准；先写入的一方只删除自己已被覆盖的声明，不回写、也不再追加覆盖，避免相互覆盖。
- **验证**：`lobby_shots` 探针在 1920×1080 / 1440×900 / 1280×800 读取 `#start-screen` 的 `scrollHeight === clientHeight`（无溢出）；1440×900 下同组选择器的可见信息块 22 → 15；把未瘦身的样式块临时放回原位与精简版对照，三种分辨率的布局矩形（主按钮 / 次级入口 / 标题 / 信息卡 / 页脚）一致；「任务简报」切换正常；`geom`、`smoke`、`verify-visuals`（0 报错）、`report`、`capture-final` 通过。

## V1.35 树木树形与阳台栏杆精修

- **树形**：`campus-v3.js` 新增 `makeTreeTrunkGeometry()`，把 0.36→0.19m 主干、0.62→0.36m 根颈、2.25m 中央梢和 4 根 0.11→0.045m 主枝按 `CylinderGeometry → toNonIndexed → Matrix4 → attribute merge` 合成单个树形模板；顶点写入 sRGB→linear 树皮明暗渐变与轻微径向色差，材质改为 `vertexColors:true, flatShading:true`。255 个实例共用同一实例矩阵，仍只增加 1 个 draw call。
- **每树色差**：叶冠实例用 `im.setColorAt()` 写入 0.88–1.04 的确定性明度/冷暖系数（基于实例坐标哈希），`instanceColor.needsUpdate=true`，让同一模板不再完全同色。
- **穿模**：`TREE_CLIP_MARGIN` 0.35→0.6m；`trimTreeCanopies()` 逐实例逐顶点检测建筑轮廓/高度，循环水平缩放 `0.94`，脱离后额外 `×0.97`；当前日志 `27 trees trimmed`。树高、树干位置与 `treeColliders` 不变。
- **阳台**：`building-beauty.js` 的宿舍阳台 `yBase` 改为 `f*floorH-0.02`，新增上下横杆、5 根立柱与两条侧扶手，移除 0.9m 实心前板和方盒式侧板；`boxCount` 增加但 draw call 仍为 3。
- **验证**：载入日志 27 trimmed、building beauty 48669 boxes；CDP 截图核对树干/主枝（-112,108 与 -255,82）及阳台栏杆（283,50），控制台 0 报错；回归测试通过。

## V1.34 树木树干与树冠穿模修正

- **问题**：V3 `trees.bin` / `trees.json` 的 4 套模板只有叶冠（模板 min y≈1.65m），源数据没有树干，导致树冠浮空、树木缺少树干；部分树冠顶点还进入了建筑轮廓。
- **树干**：`campus-v3.js` 在 255 个树实例之后追加 `v3-tree-trunks` InstancedMesh：`CylinderGeometry(0.17, 0.26, 2.7, 7, 3)`、`translate(0, 1.35, 0)`、`MeshStandardMaterial({color:0x5a4030, roughness:0.94, flatShading:true})`；按 `treeMeta.instances` 的 pos / quat / scale 组矩阵，castShadow / receiveShadow，frustumCulled=false；加入 `treeMeshes` 返回，3DGS 视图自动隐藏与恢复。
- **防穿模**：新增 `trimTreeCanopies(treeMeta, tPos)` 与 `treeTouchesVolumes()`：从 `CAMPUS.parts` 收集建筑 `ring` / `height` / bbox，候选包围盒预筛后用实例四元数与缩放变换逐顶点检查，命中 `pointInPolygon` 或 `polygonEdgeDistance < 0.35m` 即判定穿模；循环水平缩放 `sx/sz *= 0.94` 最多 8 次，脱离后额外 ×0.97；保持位置、树高、y 缩放及树干碰撞点。载入日志输出 `tree canopy clearance · N trees trimmed`（当前 17）。
- **验证**：CDP 读取 `world.treeMeshes` 名称与实例数：`v3-trees-0..3` + `v3-tree-trunks`，树干 count=255；载入日志 17 trimmed；实机截图 x=-112,z=108 视图树干可见；无控制台报错，回归测试通过。

## V1.33 游戏内键位速查

- **标记**：新增 `#keyguide-screen`（`.overlay.modal`、`role="dialog"`）与 `#keyguide-grid`；HUD 右下角新增常驻 `#btn-keyguide-hud`，暂停菜单主体新增 `#btn-pause-keyguide`；面板包含 `#btn-keyguide-close`、`#btn-keyguide-resume` 与 `#keyguide-return` 提示。
- **脚本**：构造器新增 `_keyguideFromPlay`；`openKeyGuide()` 在游玩态先调用 `pause()` 并隐藏 pause-screen，再渲染并显示速查面板；暂停态直接切换。`closeKeyGuide({resume, viaEsc})` 处理返回：主按钮强制 `resume()`；从游玩态打开时 `H` / `×` 自动回到游戏，`Esc` 或从暂停态打开时返回 `pause-screen` 并聚焦「继续任务」。
- **动态键位**：`_renderKeyguide()` 使用 `KEY_LABELS` 对应的动作与 `settings.keys`，经 `_formatKey()` 渲染成「键帽 + 动作 + 提示」行；固定键（鼠标左键、M/Tab、H、Esc）单独如实展示，共 3 组 16 行。所有文本用 `textContent` 生成，不拼接用户输入为 HTML。
- **键盘分流**：`_bindGlobalKeys()` 在捕获阶段优先拦截速查面板可见时的按键（`H` 关闭 / `Escape` 走 viaEsc），避免穿透到地图、交互或移动逻辑；`H` 仅在 playing / paused 且 settings、howto、tacmap 均关闭时打开，并忽略 `e.repeat`。`_hideAllOverlays()` 纳入 keyguide，重开 / 回菜单不会残留面板。
- **视觉**：桌面 980px 卡、三列键盘卡、细描边与金色标题；键帽为 26px 高渐变实体键，行内动作 / 备注对齐，底部提示 + 渐进入场优先级的橙色主按钮；≤1000px 两列、≤720px 单列与整宽按钮。HUD 帮助按钮固定右下 `bottom: 54px`，避开控制提示栏与左下仪表；窄屏缩短为图标 + H。
- **验证**：CDP 实测默认 `KeyW` / 自定义 `ArrowUp` 油门键均正确渲染；H→paused、H→playing、H→Esc→paused（pause-screen 可见）、暂停页→按钮→速查→继续骑行→playing 的状态链均通过；控制台 0 报错。

## V1.32 战术小地图与敌军标记

- **标记**：`.minimap-panel` 增加 `.minimap-title`（在线点 + 分隔 `/`）、`.minimap-frame` 包裹画布、`.minimap-legend` 图例及底部读数；保留 `#minimap`、`#minimap-north`、`#btn-map-open`、`#minimap-coords`、`#minimap-zcount` 与面板点击 / 键盘打开全图逻辑。地图画布保持 420×300，CSS 显示宽度由 230px 提升至 272px。
- **画布脚本**：`_drawMinimap()` 在底图之后叠加 4×4 网格、径向暗角、内框；敌军循环跳过 `dead` 与无坐标对象，核心半径按普通 4 / 精英与骑手 4.5 / 狙击手 4.8 / 指挥车 5.8 绘制，加暗描边、外发光、高光与热目标脉冲；狙击手用菱形，指挥车橙色双环。敌军画在节点 / 导航 / 弹药包之后、玩家箭头之前。
- **面板视觉**：300px 宽切角玻璃底、顶部金到青渐变线、四角取景框、自上而下的扫描光带；图例与标签 9px（窄屏 8px），`#minimap-zcount::before` 红色脉冲点；`prefers-reduced-motion` 下停止扫描和呼吸动画。响应宽度 1320/1180/900/640px 依次为 260/226/190/160px，640px 隐藏图例与读数。
- **防遮挡**：`#hud .kill-feed` 在默认宽度从 312px 下移到 382px，并在各断点下移到 360/328/300/240px；实测 1440 宽度地图底边 369px、播报顶边 382px。
- **验证**：CDP 注入完整敌军列表后 11 个活体全部绘制，`HOSTILES 11` 读数一致，画布统计 274 个高红像素；1280 / 900 / 640 下头部不横向溢出；控制台 0 报错。`geom`、`smoke`、`verify-visuals`、`report` 通过。

## V1.31 HUD 战斗读数面板

- **布局**：`.flight-cluster` 改为三行 grid：`.cluster-head` 状态、`.flight-row` 速度 + `.ammo-row` 弹匣、`.meter-grid` 三枚环形仪表。面板右上切角、暖色左边线、玻璃底与细扫描线；`bottom: 54px` 为底部操作提示让位。
- **标记**：速度行新增 `#hud-speed-fill`（0–95 km/h 比例速度轨）；弹匣行新增 `.mag-track > #hud-mag-fill`（当前弹药 / magSize）并保留 `#hud-reload` 换弹进度与 `#hud-ammo` / `#hud-reserve`；状态节点 `#hud-cluster-state`；保留 `.meter-row` / `.ring` / `.meter-copy` 与所有数据 ID。
- **脚本**：`src/hud.js` 构造器读取新节点；`update()` 写速度轨、弹匣容量条、`energy.low`（<0.18）、`heat.hot`（≥0.78）与状态胶囊（优先级 NITRO > RELOAD > CRITICAL > DASH > ONLINE）。`setRing` 只写 `--v`，移除旧的 `ring.style.width`，避免部分值把圆环压成椭圆或裁切。
- **视觉**：保留 `@property --v` 驱动的 conic 环形仪表；桌面表盘 48px，窄屏 44/40px；标签 / 数值居中，数值补 `%`；低血量 / 推进脉冲、枪管高温转红；中央氮气标签加胶囊底与描边，NITRO 倒计时更醒目。
- **验证**：1280×800 / 1440×900 / 1764×960 检查面板与 `control-hint` 不重叠；CDP 注入 68/49/11 与 18/13/84 观察数值 / 圆环 / 状态切换；换弹 / 空仓状态 `RELOAD` / `弹药耗尽`；控制台 0 报错。`geom`、`smoke`、`verify-visuals`、`report` 通过。

## V1.30 校园建筑美化

**问题前提**：V3 静态模型里约 1.8 万顶点的「实景 · 立面采样」与 1,084 顶点的「实景 · 屋顶与地面」使用从实景照片图集采样的纹理；合并导出后 UV 被拉伸/拼贴，春晖楼、基础教学楼、科技楼、图书馆等主要地标楼上呈现巨幅模糊照片拼贴（`facades.png` 大面积色块）。同时 V3 体块只有墙体/窗格，缺女儿墙、入口、阳台、屋顶设备等近景细节——骑行时近景建筑立面是"地图质感"的主要短板。V1.30 用程序化立面 + 程序化细节层替换/补足，不改碰撞、任务坐标与原有 V3 模块化建筑（一教等保留原材质）。

### 程序化立面（`src/facade-material.js`）

- **替换对象**：`campus-v3.js` 材质循环中 `name === '实景 · 立面采样'` 走 `assignFacadeAttribute(geo)` + `createProceduralFacadeMaterial()`；`name === '实景 · 屋顶与地面'` 走 `createCleanRoofMaterial()`；其余材质维持原 V3 贴图/纯色。`updateFacadeNight(facadeMats, t)` 在 `applyDaylightBase` 与 `applyArtPreset` 中同步设置 `uFacadeNight = (1-t)^1.25`。
- **建筑色调**：几何先 `toNonIndexed()`，按三角形重心查找所在建筑（`CAMPUS.buildings` bbox + `parts[].ring` 点内判定，否则取到环边的最近距离；>2.5m 用回退灰），写入逐顶点 `aFacadeTint = vec4(linear rgb, seed)`；同一三角面三个顶点同值。分类调色板：公寓 `#d7cdb9`、教学 `#cdc4b0`、科研 `#bcc6cc`、图书 `#c6b497`、餐饮 `#d4c4a8`、文化 `#c0a892`、行政 `#cfc4b0`、其他 `#c4c0b6`、周边 `#b7b2a6`，再按建筑 ID 哈希做 ±10% 明度/冷暖微调。
- **世界坐标窗格**：由 `vFacadeNormal` 取水平切向 `tang = (n.z, -n.x)`，`s = dot(wp.xz, tang)`；开间 `bayW = 3.3~3.65m`、层高 `floorH = 3.15~3.35m` 随建筑种子变化；窗洞 SDF 0.5×0.54 格、内缩玻璃 0.416×0.456 格、白窗框 + 十字窗棂；玻璃为深蓝→天光竖向渐变 + 斜向反光 + 按窗哈希决定窗帘；夜间 `lit = step(0.56, hash(bx, fl, seed))` 输出暖色 `emitCol`，`totalEmissiveRadiance += bEmit * uFacadeNight`。窗框/窗棂边缘用 `fwidth` 计算像素足迹 `aa` 做 `smoothstep` 抗锯齿，远处不闪烁。
- **噪点修复**：透视插值会让"顶点值相同"的 varying 仍有 ulp 级逐像素抖动；直接把它喂给 `sin` 哈希会让窗帘/亮窗逐像素跳变（雪花噪点）。片元开头把种子量化到 `1/2048`，同一三角面内哈希输入逐位一致。
- **屋顶**：`createCleanRoofMaterial()` 以世界坐标 2.6m 网格生成灰色屋面（逐格明度变化 + 细缝 + 噪声），替换原来的拉伸采样贴图。

### 建筑细节层（`src/building-beauty.js`）

- **V3 高度场**：`buildV3HeightField(positions, indices, staticMeta)` 在 `campus-v3.js` 载入静态数组后构建 1m 网格（x∈[-520,520]，z∈[-320,320]，1040×640），跳过路面/标线/草皮/绿篱等材质；屋面三角面投影光栅化 + 墙顶顶点撒点；注意静态 `index` 为材质内局部索引，必须加 `m.vStart`。查询 `heightAt(x,z,r=1.25)` 取 3×3 邻域最大值。**这一步是关键**：campus-data 的轮廓常把主塔和低层裙房/连翼画在同一个多边形里（jichu、keji、new-dorm 等），直接按 part 高度放檐口会出现悬空"脚手架"。
- **细节生成**：`buildBuildingBeauty(scene, heightField)` 遍历 `CAMPUS.buildings[].parts`（`activeParts` 过滤被更大同高轮廓包含的重复 part）。每条边按 ≤3.6m 切段，逐段三点取**最低**檐高，跳过高度 <3.6m 的空地；连续同高小段用 `runsOf` 合并，再放置：女儿墙（高 0.56m）+ 压顶 + 檐口线脚；楼层腰线（每层高，高 ≥9m 才加）；转角壁柱（仅凸角，高度取该点实际檐高）；公寓/周边阳台（按实际屋面高度裁掉顶层/裙房）；空调外机（按墙高裁剪）；餐饮/其他/周边底商遮阳棚 + 暖光招牌；主体 part 主入口雨棚（沿最长边在中心 ±20%/±35% 内找有墙体的位置，含金属门头、两根立柱、玻璃门、招牌色带、棚下灯带）；屋顶楼梯间/空调机组/水箱/太阳能板阵列/花池/高层桅杆 + 障碍灯 + 红旗（均按落点实际屋面高度落地，太阳能板逐块校验相邻高度）。
- **合批与昼夜**：所有细节合并为 3 个 `BufferGeometry`（`detail` 顶点色 PBR、`glow` 暖光自发光、`beacon` 红色障碍灯），约 2.54 万方块 / 30.1 万三角形，3 个 draw call，仅 `detail` 投影（静态阴影烘焙一次）；`setDaylight(t, presetEmissive)` 调整灯带与障碍灯强度。`group` 必须 `scene.add(group)`（Three 的 `add` 会把网格从原父级移出）。
- **3DGS 兼容**：`game.js` 的 `_enterSplatView()` 隐藏 `world.beauty.group`，`_exitSplatView()` 恢复，避免细节层浮在 3DGS 实景全图/航拍/`?splat=ride` 画面上。

### 验证

- `npm test`、`npm run test:smoke`、`npm run test:visuals`（0 控制台报错）、`npm run test:shots` 全部通过。
- GPU 探针（RTX 5070 / D3D11）：正午、黄昏与夜景下检查图书馆/基础教学楼/食堂/公寓/一教/大厅等视角，窗格无噪点、高层无悬空檐口、阳台/入口雨棚/屋顶设备/亮窗正常；`?splat=1` 下打开 3DGS 全图 `beautyVis=false`、返回骑行 `beautyVis=true`，控制台 0 报错。
- 说明：探针期间检测到头像/WebView 等其他进程占满 GPU，headless 帧率读数不稳定，未将其作为性能结论；细节层规模与替换前（约 2.59 万方块 / 31.1 万三角形、2–3 draw call）持平。


## V1.29 大厅指挥台与可操作校园镜头

- **结构**：`#start-screen` 新增 `.start-aurora`（指针跟随的暖/冷聚光）与 `.start-grain`（扫描线/暗角）装饰层；`.start-top/.start-main/.start-foot` 提到 z-index 3，CAMPUS FILM 提到 z-index 4。所有新视觉样式均以 `#start-screen` 前缀追加在 `styles.css` 末尾，不改变其他界面。
- **指挥台**：`.start-deck-head` 标注 COMMAND DECK；主按钮 `#btn-start.start-cta` 含 `.cta-icon` / `.cta-copy` / `.cta-key`，其余按钮放入 `.start-secondary` 并使用 `.action-tile` 与内联 SVG 图标、T/H 键帽。旧按钮 ID、`.btn-guide`、`.btn-splat-tour` 与点击处理保留。
- **镜头控制**：`#menu-film` 新增 `#menu-film-prev`、`#menu-film-next`、`#menu-film-steps`；`_bindUI()` 用 `MENU_SHOTS` 生成 5 个 `.film-step` 按钮（含镜头名 aria-label/title），点击调用 `_menuFilmSelect(i)`；`_menuFilmSelect()` 将 `menuTime` 设为对应镜头起点并同步 `_menuShotIndex` / 标签；`_menuFilmJump(delta)` 处理前后；`_setMenuFilmLabel()` 更新步骤的 `.active` 与 `aria-current`；`_bindGlobalKeys()` 在菜单态处理 `BracketLeft/BracketRight`。
- **指针动效**：`_bindLobbyFX()` 在构造器 `_bindUI()` 后调用，pointermove 经 rAF 写入 `--mx/--my`（画面聚光）和 `--panel-px/--panel-py`（档案卡透视：`perspective(1200px) rotateX(...) rotateY(...)`，最大约 ±1.2°/±1.5°），pointerleave 复位；按钮 pointerdown 生成 `.btn-ripple`，animationend 与 700ms 定时器双保险移除。
- **材质与层级**：玻璃卡保留 `backdrop-filter: blur(16px) saturate(1.16)`，新增顶部渐变流光 `::after`（8s 往复）、指针局部光斑；标签页以背景/边框过渡替代旧下划线，激活态颜色立即切换；面板 `lobbyPanelIn` 入场；统计卡、简报行增加 hover 反馈。`prefers-reduced-motion: reduce` 下关闭倾斜、流动光、面板动画与按钮过渡。
- **响应式**：1440×900 与 1764×960 实测 `scrollHeight === clientHeight`；≤900px 按钮卡三列、≤640px 两列并隐藏顶部镜头控制台；既有关闭窄屏档案卡的规则保留。
- **验证**：CDP 实测镜头下一段/第 4 段/[ 键分别切到图书馆前/学二食堂/西操场，`.film-step.active` 同步；标签页切换后内容与 class 一致；涟漪清理；`fps`/CSS 变量更新。`geom.test`、`smoke.test`、`verify-visuals`、`report` 全部通过，控制台 0 报错。

## V1.28 终局带压突围

**问题前提**：V1.25 的诊断指出核心循环缺「选择的重量」，V1.26/V1.27 继续投入第一人称手臂与音效保真。玩家记住一局 20–30 分钟体验的是结尾峰值，而当时一局积累的升级、击杀、走位在结尾全部归零成「进圈 → 停稳 → 按住 E 1.5 秒」。Boss（900 HP）和追击骑手已经在场上、追击流场也已锁定玩家，但撤离窗口直到玩家踏进正门 14m 才开启——张力素材齐全，却没有被接到胜负上。

**Fun hypothesis 对齐**：这游戏好玩的核心是「高速机动 × 精准枪法 × 停车风险的持续切换」。终局把「停车风险」从节点交互再复用到撤离交互，让三层钩子在最后一分钟同时拉满，而不是突然收摊。

| 机制要素 | 内容 |
|---|---|
| purpose | 让终局成为一局的压力峰值，且复用既有系统，不新增物件/模型 |
| player experience goal | 「我贴着倒计时冲进去了」或「我差一秒没到」，而非「我清完了」 |
| inputs | 第三节点模块选择确认；玩家位置/速度；`E` 交互键；受击事件；`dt` |
| outputs | 倒计时状态与 HUD 面板秒数；突围横幅/电台；撤离读条进度；超时失败或撤离结算 |
| edge cases | 选卡界面（`state=upgrade`）倒计时不走；检查点恢复重置倒计时；玩家已在校门范围内确认第三节点（兜底 `_startExtractWindow` 不重复启动）；受击打断有 3s 提示冷却防刷屏 |
| failure states | 倒计时归零 → 专用失败原因 + 0.88s 慢动作失败流程；检查点保留已启动节点与升级 |

**改动清单**：

| 改动 | 落点 | 数值 / rationale |
|---|---|---|
| 倒计时起点前移 | `_chooseUpgrade()` 的 `doneCount>=3` 分支调用 `_startExtractWindow({silent:true})`；原分支里 `extractWindowActive=false` 的重置删除 | 选完模块即刻进入突围段，「选卡 → 突围」成为连续体验。原兜底 `_updateInteractions` 里 `if (!extractWindowActive)` 保留，只服务异常路径 |
| 窗口长度 | `CFG.EXTRACT_WINDOW: 60 → 75` | **[PLACEHOLDER]** 最远节点学二食堂 (281,-18) → 正门 (-167.5,217) 直线约 506m，巡航 12.5m/s 直线 40.5s；路径系数 1.35（绕行建筑）× 交战/起步余量 1.2 ≈ 65.6s，取 75s 留缓冲。验证路径见下 |
| 撤离读条可打断 | `_handlePlayerHit()` 中 `gateProgress>0` 时清零；`CFG.EXTRACT_INTERRUPT` 开关；3s 横幅冷却 `_lastInterruptNotice` | 原失败文案已要求「先清出道路」，但机制上硬冲无惩罚，文案与机制不一致。打断后玩家须先清场，或卡指挥车 `cooldown 2.1s` 的炮击间隙再交互 |
| 检查点兼容 | `retryFromCheckpoint()` 在三节点已完成时重新生成指挥车并静默重启窗口；恢复横幅补「突围倒计时已重置」 | 检查点语义即重置当前段压力；不重置则玩家重试后要么窗口永不开启、要么沿用剩余秒数 |
| 文案同步 | 大厅简报、操作说明、Boss 面板、选卡撤离情报、失败原因 | 消除全部「60 秒撤离窗口 / 到正门开启」旧口径；面板倒计时 ≤15s 转红 |

**系统交互矩阵**：

| 交互 | 判定 |
|---|---|
| 倒计时 × 升级选卡界面 | intended（选卡时 `state=upgrade`，`_updateExtractWindow` 直接 return，不偷玩家时间） |
| 倒计时 × 检查点重试 | intended（重置为满值，与分数清零一致） |
| 受击打断 × 校门进度回退 | intended（两条衰减路径叠加但都趋向 0，不会互相打架） |
| 突围倒计时 × Boss 击毁奖励 | acceptable（击毁 +2500 分与 40 发备弹仍是纯可选收益，不影响撤离；S 门槛是否因此被 Boss 绑定属 [待验证]） |
| 突围倒计时 × 暂停/全图 | acceptable（`_updateExtractWindow` 仅在 `playing` 递减；`state=map` 不推进，与既有暂停语义一致） |

**失败信号定义（playtest 判读口径）**：

- **A 级失败**：从第三节点确认到抵达正门的用时 P50 > 60s，或超时失败率 > 40% —— 75s 太紧，上调到 90s 或提高冲刺能量；
- **B 级失败**：用时 P50 < 45s 且玩家在正门无受击、无减速、无走位决策 —— 75s 太松，下调到 65s，或让追击骑手在终局段获得速度加成；
- **C 级失败**：撤离读条被受击打断的发生率接近 0 —— 打断机制没制造决策，说明正门火力密度不足，或玩家已学会先绕开全部敌人。

**验证**：`test:report` 断言窗口激活时点、读条打断、检查点重启，以及 `最远节点直线通勤 < 窗口 × 0.6`（40.5s < 45s）；`npm test`、`test:smoke`、`test:visuals` 全通过；CDP 实跑走通「三节点 → 突围倒计时 → 校门撤离 → 结算」，控制台零报错。75s 属 [PLACEHOLDER]，未做真人 playtest，不承诺手感已校准。

## V1.27 写实武器音效与换弹同步

- **新合成原语**（`src/audio.js`）：
  - `_burst(t,dur,vol,filterType,f0,f1,pan,q,attack)`：用极短 `attack` 的噪声触发射击/金属瞬态，弥补旧 `_noise()` 固定 8ms attack 的钝化；仍经 `_envGain→sfxGain→master→compressor→destination`。
  - `_metalClick(t,freq,vol,pan,decay,bright)`：非谐三角/正弦/方波泛音 + 带通噪声 + 极短高频 burst，用于枪机、弹匣扣、拉机柄和空仓。
  - `_thud(t,f0,f1,dur,vol,pan)`：正弦下扫 + 三角泛音，用于枪口/弹匣落位的胸腔感。
- **`shoot()` 七层结构**：超音速裂声（2 个 burst）→ 枪口爆裂主体（burst + bandpass + lowpass 噪声）→ 低频胸腔（2 个 thud + 三角）→ 中频“砰”（锯齿下扫 + bandpass）→ 43ms 后自动机金属声（2 个 metalClick）→ 75/140/230ms 三次街道/立面反射 → 枪管热振铃。随机 p=0.93–1.07、强度 v=1.9×(0.9–1.0)、pan ±0.025；`_shootLast` 45ms 限速保留。
- **`reload(total=1.65)`**：`dur = clamp(total, .5, 2.2)`，所有事件按 `at(f)=t+f·dur` 排程：5% 贴腮/布料、9% 弹匣扣、25% 旧弹匣脱离、50% 新弹匣推入、61% 到位、78% 拉机柄、94% 枪机复位、98.5% 装备回落；`_startReload()` 传 `this.reloadTotal`，与加速/过载缩短的换弹动画严格同步。
- **`weaponRaise()/weaponLower()/empty()/shell()`**：布料噪声、袖口/背带、金属件与落位 thud 分层；`shell()` 抛壳口声 + 3 次间隔约 0.14–0.20s、音量 0.6 递减的弹壳弹跳。`hit / headshot / kill / explosion` 等既有反馈未改。
- **验证**：真实 AudioContext `running`，方法调用零异常；OfflineAudioContext 峰值/RMS：shoot 0.080/0.0043、reload 0.078/0.0047、raise 0.023/0.0012、lower 0.025/0.001、empty 0.012/0.0004、shell 0.013/0.0004；可闻尾音 shoot 0.77s、reload 1.83s。`geom.test`、`smoke.test`、`verify-visuals` 通过。

## V1.26 第一人称手臂改用专用 PBR 模型

- **资产**：`assets/models/tactical_hands.glb`（8.5 MB，30273 顶点/93495 索引，单网格四贴图：baseColor / metallicRoughness / normal / emissive），来源 Summer Engine「Tactical Gloved FPS Hands」，作者 Ern aren，CC0；记录见 `assets/models/NOTICE-tactical-hands.txt`。`assets.js` 在 `loadCombatAssets()` 的 `Promise.all` 中并行加载，失败时 `.catch(() => null)` 回退，不阻塞游戏启动；返回 `handsTemplate` / `handsClips`。
- **挂载**：`_buildWeaponView()` 优先调用 `_buildFPSArms(gun, envMap)`，程序化 `_buildFPSHands()` 仅在 `handsTemplate` 缺失时生成。`_buildFPSArms()` 在资产本地测得指尖簇锚点 `HAND=(-0.386,0.859,-0.493)`、肘端 `ELB=(0.366,-0.826,0.521)`，把 `ELB-HAND` 方向映射到两条前臂方向，并给材质挂上枪模环境贴图（envMapIntensity 0.6）。
- **姿势**：克隆同一个静态手臂两份，基座分别位于 gun 本地 `(-0.06,-0.145,-0.585)` 和 `(0.06,-0.16,0.10)`，朝向前臂方向 `(-0.15,-0.9,0.4)` / `(0.2,-0.9,0.4)`，pivot scale 0.3；因是枪模子节点，V1.22 的 `viewRaise/viewKick/sway` 和 V1.16 换弹倾斜自动作用到手臂。双手不改枪的弹道/准星。
- **保留的世界层**：Stock 仍隐藏（V1.21 起）；枪身、双手以枪模视觉为主，第三人称枪模/骑手不变；`_buildFPSHands()` 仅保留为 fallback，仍为 55 个分段网格。
- **验证**：CDP 检查 `assets.handsTemplate=true`、`fpsArms.children.length=2`、手臂网格 2、`fpsHands=null`、Stock=false、FOV=68、无控制台错误；资源加载失败时 fallback 可用；`geom.test`、`smoke.test`、`verify-visuals` 通过。

## V1.25 决策可读性与难度方向修正

**问题前提**：V1.21–V1.24 连续四版投入第一人称视觉保真，反馈通道（hitmarker / 飘字 / 方向弧 / 顿帧 / 音效）已相当完整。继续加视觉细节的边际收益递减——当前掉收益的地方不是"看起来不对"，而是**玩家全程没有一次需要权衡的决策**。三节点顺序任意、六张模块全是被动 +X% 乘数、检查点几乎无惩罚，且结算页看不到本局做过什么选择，"下一局换个打法"缺少支点。

**这一版不加系统、不改平衡数值**，只补三处让既有决策显形的东西，外加修一个确定性缺陷。

| 改动 | 设计意图 | 落点 |
|---|---|---|
| 选卡前显示下一节点战术情报 | 把「随机抽三张数值卡」变成「针对下一场交火备战」：拿到「制高点 · 双狙击手封锁」后选散热还是换弹，才是一次决策 | `index.html#upgrade-intel`、`_openUpgradeChoice()`、`_activateNode()` 传 `nextIntel`；数据复用 `NODES.tacticLabel / radio` |
| 结算展示路线 / 构筑 / 重试次数并写入战报 | 服务 long-term loop：玩家能看见上一局选了什么，才有对比动机；同时给出唯一可复盘的数据源 | `index.html.result-report`、`_completeMission()`、`_saveRunLog()`、`RUNLOG_KEY`（最近 20 局） |
| 检查点重试保留 `activeOrder` 与 `deaths` | 路线与重试次数属于「本局」而非「本次生命」，原先第一次死亡后即丢失 | `retryFromCheckpoint()` |
| 难度方向修正 | 原 `recruit.accuracyAdd=+0.10` / `nightmare=-0.08` 与 `damageMul` 反向：新手被命中的**次数更多**（红闪/震屏/方向弧更频繁），噩梦反而更安静。反馈通道与难度意图相反 | `DIFFICULTIES`：新兵 `-0.10`、噩梦 `+0.08` |

**难度 rationale**（步枪手 accuracy 0.62 / damage 5，含 `hostiles.js` 的 `clamp(chance, 0.06, 0.72)`）：

| 难度 | 命中率 | 单发伤害 | 期望伤害/发 | 受击频率 |
|---|---|---|---|---|
| 新兵 | 0.52 | 3.5 | 1.82 | 最低 |
| 老兵 | 0.62 | 5 | 3.10 | 中 |
| 噩梦 | 0.70 | 6.75 | 4.73 | 最高 |

`tests/report.mjs` 断言这三个值单调递增，并断言 `accuracyAdd` 与 `damageMul` 同向，避免回归。

**失败信号定义（下一轮 playtest 判读口径）**：

- **A 级失败**：情报条上线后，构筑选择分布仍与上线前同样收敛（例如 >70% 局都选同一张卡）——说明情报没改变决策，该动的是卡本身而不是提示文案。
- **B 级失败**：`runLog` 的路线分布 >70% 收敛于单一顺序——说明三节点「顺序任意」实际是假的，距离/增援编成在强迫一条最优路线。
- **C 级失败**：`deaths` 集中在第三个节点之后或撤离窗口——说明终局压力曲线断崖，而非递增。

**待验证（未在本环境 playtest，不写死结论）**：

- `hostiles.js` 的 `clamp(chance, 0.06, 0.72)` 会吃掉 sniper `0.82` 等高精度敌人在各难度间的命中率差异；需记录各难度实际受击间隔后再决定是否提高上限。这是 [待验证]，不是已确认的平衡问题。
- 分数系统只有 source 没有 sink，S 门槛 6800 与真实可得分数是否匹配、Boss 2500 分是否为 S 的事实门槛，需从 `runLog` 取样本核对。
- 六张模块卡仍全是被动乘数，没有一张制造新玩家决策。这是 V1.26 的方向候选，但改它会推翻现有平衡，需先确认。

**验证**：`npm test`、`npm run test:smoke`、`npm run test:visuals`、`npm run test:report` 全通过；CDP 实跑走通「节点启动 → 情报条 → 选卡 → 失败 → 检查点重试 → 三节点 → 撤离结算 → 战报落盘」，控制台零报错。难度方向为纯配置改动，未改变命中率以外的任何数值链。

## V1.24 第一人称护具手套细化

- **手部网格**：`_buildFPSHands()` 重建为 55 个 Mesh：左手 26 个（椭球手背 1、四指各 4 节/护片/关节带共 20、拇指 2、前臂 3）、右手 29 个（手背 1、护甲 3、四指各 3 段 12、拇指 2、前臂与护腕 3 等）。左手握 Foregrip，右手握 PrimaryGrip，全部为 gun 子节点并继承 raise/kick/reload/sway。
- **解剖结构**：每根四指由 3 个胶囊节段组成（近节 r.030–.028、中节 .027–.025、远节 .022–.021），Y 轴偏移以 π/2 横置；在关节位置增加 TorusGeometry 关节带（r .033/.031、管径 .005）和皮革指背护片，拇指分两段，前臂为锥形圆柱 + 护腕 + 束带。
- **材质**：新增 `_makeHandDetailTexture(kind)`，用 Canvas 生成 256² 织物纹理（经纬线 + 细颗粒）或皮革纹理（颗粒 + 擦痕），`repeat(2.5,2.5)`、sRGB、各向异性 4。织物材质 `0x3b4036` roughness 0.9 env .15；皮革 `0x5a4d3a` roughness .82 env .2；护甲 `0x1f2627` metal .22 env .35；前臂 `0x20251f` roughness .96。材质接入 V1.18 的 `_weaponEnvMap`。
- **保留布局**：不改变 V1.23 的正面枪身（仅 Stock 隐藏）、FOV 68°、基线 `(0.13,-0.14,-0.62)`、scopeParts ADS 显隐、枪口特效与枪管命中逻辑。
- **验证**：CDP 显示 `fpsHands.children.length=55`、Stock=false、FOV=68、无控制台错误；`geom.test`、`smoke.test`、`verify-visuals` 通过。

## V1.23 第一人称正面枪身 + 可见持枪双手

> 注：V1.24 已将该版简化手套升级为多节手指与程序化织物质感。

- **撤回总成筛选**：删除 V1.22 的 `keep`/`keepNames` 隐藏逻辑；`_buildWeaponView()` 现在仅隐藏 `SpareMagazine` 与 `Stock`，机匣（M4A1Body_01..07）、Magazine、Foregrip、PrimaryGrip、RearIronSight、OpticMount 与自定义镜筒（仅 ADS 显示）均恢复。第三人称世界枪模不变。
- **双手可见性**：`_buildFPSHands()` 仍生成 23 个网格（左右手各掌背、四指、拇指、护片、袖口、短前臂），全部保持可见；`glove.color=0x635540`、roughness 0.86、envMapIntensity 0.22；护片 `0x252c2d`/metal 0.14；袖口与前臂 `0x2d3029`。双手是 gun 子组，继承 raise/kick/reload/sway。
- **镜筒与基线**：`scopeParts.visible = !!ads` 保持 V1.21 行为；`gun.scale=0.3`、`gun.position=(0.13,-0.14,-0.62)`、第一人称 FOV 68°；腰射显示机械瞄具。
- **验证**：CDP 检查可见枪模网格 42 个、手部网格 23/23 可见、Stock 不可见、FOV=68、无报错；`geom.test`、`smoke.test`、`verify-visuals` 通过。

## V1.22 第一人称只保留枪管总成

> 注：V1.23 已撤回该筛选，恢复正面枪身与双手；下文仅作历史记录。

- **保留集合**：`_buildWeaponView()` 构造完枪模、双手与自定义镜筒后，用 `keepNames = ['M4A1Body_00_Barrel','MuzzleDevice','Suppressor','FrontIronSight']` 收集这些对象及其祖先/后代到 `keep` Set，随后 `gun.traverse(o => { if (o.isMesh && !keep.has(o)) o.visible = false; })`。隐藏项包含 Stock、Magazine、M4A1Body_01..07 接收器/抛壳窗/快慢机/扳机、PrimaryGrip、Foregrip、ChargingHandle、RearIronSight、OpticMount、SpareMagazine、fp-hands 的 23 个网格和自定义镜筒。
- **构图**：`gun.scale=0.34`，`gun.position=(0.12,-0.12,-0.50)`，`weaponViewBase` 在之后采样；枪管朝向仍为本地 -Z（世界前向）。第一人称画面只显示从右下伸向准星的枪管/护木/消音器总成。
- **镜筒与 ADS**：`_updateCamera()` 中 `scopeParts` 一律 `visible=false`；`V` 镜的 2D 叠加层、FOV 与命中逻辑不变。第三人称世界枪模不受影响。
- **动画兼容**：枪管总成仍受 `viewRaise/viewKick/_fpSwayX/_fpSwayY`、换弹倾斜驱动；`weaponFlash` 挂在 gun 本地 `(0,0.03,-1.56)`，枪口特效世界坐标由 `weaponFlash.getWorldPosition()` 获取；弹匣节点仍存在但被隐藏。
- **验证**：CDP 筛选枪模可见网格得到 4 项：`FrontIronSightGeometry`、`MuzzleDeviceGeometry`、`SuppressorGeometry`、`M4A1Body_00_Barrel`；`Stock.visible=false`、手部可见网格 0/23、FOV=68、无控制台错误；`geom.test`、`smoke.test`、`verify-visuals` 全部通过。

## V1.21 第一人称隐藏枪托

> 注：V1.22 已将第一人称进一步收紧为只保留枪管总成。

- **隐藏节点**：`_buildWeaponView()` 在找到 `SpareMagazine` 后执行 `const stock = gun.getObjectByName('Stock'); if (stock) stock.visible = false;`，Stock 下的 `StockGeometry` 随之不渲染。该隐藏只作用于第一人称武器视图（含 ADS 镜内枪模），世界中的骑手/第三人称枪模使用另一份模型，不受影响。
- **基线复位**：`gun.position` 从 V1.19 的 `(0.11,-0.07,-0.55)` 改回 `(0.13,-0.14,-0.62)`；`weaponViewBase` 在隐藏节点、复位位置之后采样，因此抬枪/后坐/换弹/惯性/双手/枪口焰相对正确的新基线叠加。`scale=0.3`、基础 rotation x 0.045 不变。
- **画面**：第一人称腰射显示枪管/护木前段、机匣、弹匣、握把与持枪手，枪托不入画；ADS 同样隐藏枪托，镜内叠层与命中判定不变。
- **验证**：CDP 探针确认 `Stock.visible=false`、FOV=68、第一人称 base `[0.13,-0.14,-0.62]`、手部 23 个组件且无控制台错误；`geom.test`、`smoke.test`、`verify-visuals` 全部通过。

## V1.20 融合版：V3 可玩世界 + 3DGS 实景航拍
### V1.20.1 优化：后台载入 / 景点巡航 / 画质

- **后台载入**（`main.js`）：`wantSplat && !splatRide` 时不再在 boot() 内 await `createSplatWorld()`；大厅显示并启动后通过 `requestIdleCallback`（超时 600ms 兜底）调用 `startSplatLayer()`，加载完成回调里 `splatWorld = sw; window.__SPLAT__ = sw; game.attachSplatWorld(sw)`（回填 `game.splatWorld` 并移除大厅 `#btn-splat-tour` 的 `hidden`）。boot 进度条：V3 场景 8–66%，引擎 72%，资源 76–97%。未就绪时打开全图自动走 V3 正射底图分支，不阻塞。
- **景点预设与平滑飞行**（`splat-world.js`）：`TOUR_SPOTS` 定义 overview/west/lib/canteen/gate/teach 六组 `{target,yaw,pitch,dist}`；`tourGoTo(id|index, dur=1.7)` 记录 `from/to`，`updateTour()` 用 `easeInOutCubic` 逐帧插值 `target/yaw/pitch/dist`（yaw 走最短角），完毕清空 `transition`；拖拽/平移/缩放取消 transition。`tour.auto` 默认 true，`autoTimer > 9` 自动切到下一景点（`dur=2.6`）；交互把 `autoTimer` 置 -5（延迟约 14s 再续）。`tourSetAuto/tourSetDragging/tourGoTo/getTourSpots` 暴露给 UI。
- **悬浮景点标签**（`splat-world.js` + `game.js`）：`updateTour` 每帧缓存 `lastTourCam = {pos,r,u,f,fov,aspect,width,height,K}`；`projectTourPoint(x,y,z)` 以 `mapPos` 变换后用相机基投影，返回屏幕 CSS 像素与深度（越界/背后返回 null）。`index.html` 中 `.st-pin[data-tour-spot]` 按钮在 `main.js` 渲染循环里经 `game.updateTourLabels()` 每帧定位（`translate3d`）、越界加 `.off`、距离 >700m 淡出；同时同步底部 `.st-spot.is-active` 与自动巡航按钮文案。
- **UI**（`index.html` + `styles.css`）：`.st-top-actions` 增加 `#splat-tour-auto`（「自动巡航：开/关」）；`.st-bottom` 改为景点按钮行 `.st-spots` + `.st-footrow`（徽标 + 键位提示）；新增 `.st-pins/.st-pin` 悬浮标签样式；`#tacmap-sub` 在 openMap 时按 `_mapUsesSplat` 切换「3DGS 实景渲染」/「实景俯视 3D」。
- **画质**：`createSplatWorld` 向 `startViewer` 传 `aa: true`（PlayCanvas gsplat `antiAlias`）；vendor bundle `calcPixelRatio` 上限由 1.25 调至 1.5。
- **验证**：`geom.test`、`smoke.test`、`verify-visuals`（0 报错）、`capture-final` 全部通过；GPU 探针确认大厅 2.9s 可见时 3DGS 尚未就绪且按钮隐藏、约 7.5s 后台就绪后按钮显示；点击景点按钮切换 `spot=west`/`gate` 且相机参数到位，悬浮标签仅显示视野内景点，自动巡航开关往返与 `Esc` 返回正常，无控制台错误。


- **定位调整**：3DGS 航拍采集在贴近地面（尤其树冠/窄道）时分辨率不足，直接替换骑行场景会发虚；V1.20 改为「V3 负责可玩近景，3DGS 负责俯视/航拍」：默认骑行、碰撞、昼夜、任务、第一人称与 HUD 全部沿用 V3；3DGS 层（`src/splat-world.js` + `vendor/supersplat-viewer.js` + `assets/v3gs/scene.sog`，约 3s 载入）默认在硬件 WebGL2 下预加载，只在需要时显示。
- **URL 开关**（`main.js`）：`?splat=0` 禁用 3DGS 层（全图回退正射底图）；默认硬件启用 3DGS 层但 `splatRide=false`；`?splat=1` 在测试模式/强制加载 3DGS 层（GPU 探针用）；`?splat=ride` 同时启用 V1.17 的全 3DGS 骑行（`splatRide=true`，玩法镜头略抬高 1.9m/拉远 1.1m，仅该模式生效）。
- **显示层状态机**（`game.js`）：`_splatView` 表示 3DGS 画布正在替代 V3 静态场景；`_splatAerial` 表示当前为航拍视角（隐藏摩托/佣兵/枪模/开场地标箭头）。`_enterSplatView(aerial)` 加 `body.splat-view`、`world.setTransparent(true)`、清屏 alpha 0、隐藏 `staticMeshes`/`treeMeshes`/`gateSign`/`_orthoMap`/雨线；`_exitSplatView()` 全部还原（`setTransparent(false)` 恢复天空背景、静态网格与雨线，按当前开镜/第一人称状态还原骑手可见性）。`openMap()` 在 `splatWorld.ready` 时 `_mapUsesSplat=true` 并 `_enterSplatView(true)`；`closeMap()` 恢复（`splatRide` 模式只 `_setSplatAerial(false)`）。`_applyViewVisibility()` 读取 `_splatAerial` 以确保 tick 中不会把骑手重新显示出来。
- **实景航拍游览**：`splat-world.js` 增加独立轨道相机 `tour = { target:[-20,6,-10], yaw:0.80, pitch:0.74, dist:380, fov:54, idle }`：`updateTour(dt, daylight)` 生成 V3 坐标下的眼位与朝向，经 `mapPos/mapDir` 映射到查看器世界并驱用 PlayCanvas 相机；`startTour/stopTour/tourOrbit/tourPan/tourZoom` 由 `game.js` 的 `startSplatTour()` / `_bindSplatTourControls()` / `endSplatTour()` 调用（Canvas 覆盖层 `#splat-tour-screen` 捕获指针：左键旋转、右键/Shift+左键平移、滚轮缩放 85–760m；空闲 5s 后 yaw 自动漂移 0.018rad/s）。`startSplatTour()` 保存/清理敌人与音频、切换 `state='splatTour'`、显示 `#splat-tour-screen`；`endSplatTour()` 调 `enterMenu()` 并退出实景视图。`main.js` render loop 对 `state==='splatTour'` 调 `splatWorld.updateTour(dt, game.settings.daylight)`，否则在 `game.isSplatViewActive()` 时对 Three 相机调 `sync()`；`?splat=ride` 的 `playing` 状态另做存活佣兵 `hasLineOfSight` 遮挡剔除。
- **界面**（`index.html` + `styles.css`）：主菜单 `start-actions` 新增 `#btn-splat-tour`「实景航拍」（无 3DGS 层时由 `main.js` 隐藏）；新增 `#splat-tour-screen` 全屏透明覆盖层（标题/副标题/返回大厅按钮/底部徽标与键位提示），`body.splat-view` 控制 `#sky-backdrop/#splat-canvas/#splat-tint` 显示；`.splat-tour-overlay` z-index 57，顶部渐变 + 底部渐变压暗文字背景。
- **底图重烘焙**：`assets/v3gs/campus_ortho.jpg` 与 `ground.json` 用 9.85°/1.005 精配变换重新生成（旧 V1.12 底图基于错误近似对齐），小地图与 V3 建筑/道路对位明显改善。
- **回归**：`node tests/geom.test.mjs`、`npm run test:smoke`、`npm run test:visuals`（0 控制台错误）、`npm run test:shots` 全部通过（`?test=1` 下不加载 3DGS，走 V3 路径）；硬件 GPU 探针（`?splat=1`）验证：V3 骑行默认 `splatView=false`、全图 `body.splat-view` + `staticVis=false` + `bikeVis=false`、关闭全图恢复 V3；大厅进入「实景航拍」后 `state=splatTour`、拖拽改变 `yaw/pitch`、滚轮改变 `dist`、退出恢复菜单且无报错。

## V1.19 第一人称枪托构图

> 注：V1.21 已按需求改为第一人称隐藏枪托；下文保留为历史实现记录。

- **基线位置**：`_buildWeaponView()` 的 `gun.position` 由 `(0.13, -0.14, -0.62)` 改为 `(0.11, -0.07, -0.55)`，保持 `scale=0.3`、`rotation=(0.045, 0, -0.015)`。`weaponViewBase.pos` 在改造后采样，所以抬枪/后坐/换弹/转身惯性/双手/枪口焰都相对新基线叠加。
- **构图结果**：枪托（Stock 中心本地约 z=0.519）和握把随枪模上移、内收后进入右下方视野；枪托底板、贴腮部位和机匣同时可见。原来枪模偏低，枪托落在画面下缘之外，只剩枪管/护木和弹匣区域。
- **兼容项**：第一人称 FOV 仍为设置值-4°（默认 68°）；ADS 的 `CFG.SCOPE_FOV` 与镜内枪模独立；准星命中仍用相机射线。
- **验证**：CDP 对枪托后段采样点做屏幕投影：gun 本地 `(0,-0.076,0.74)` 落在 1440×900 画面的 `(1074,752)`，握把与枪托底板均在画面内；换弹/开火探针无报错，`geom.test`、`smoke.test`、`verify-visuals` 全部通过。

## V1.18 第一人称 PBR 枪模、双手与惯性

- **环境反射**：`_buildWeaponView()` 调用 `_makeWeaponEnvMap()`：Canvas 生成 1024×512 的天空/地面渐变与三个柔光箱亮斑，转 equirectangular 后用 `PMREMGenerator.fromEquirectangular()` 生成环境贴图，保存在 `_weaponEnvMap` / `_weaponEnvRT`。克隆材质统一挂 `envMap`；带 map 的枪身材质置为 `color(0.55,0.61,0.72)`、`metalness=0.82`、`roughness=0.42`，聚合物/瞄具材质保持低金属度并接 envMap（强度 0.7–0.95）。第一人称补光降到 1.0 / 0.55 / 0.38。
- **腰射机械瞄具**：`scopeParts` 保存后用 `_updateCamera()` 每帧 `part.visible = ads`；腰射只保留枪模自带机械瞄具，ADS 才显示加长镜筒并叠加镜内叠层。注意 `_buildFPSHands` 与镜筒均为枪模子节点，互不依赖。
- **双手**：`_buildFPSHands(gun, envMap)` 创建 `fp-hands` 组（23 个 Mesh）：左手掌背胶囊 + 四指 + 拇指 + 4 片指节护片 + 袖口 + 短前臂，握在 Foregrip（gun 本地 0,-0.17,-0.58）；右手对应手枪握把（约 0,-0.19,0.10）。手套颜色 `0x040808`、roughness 0.94、env 0.12；护片 `0x121a1c`；前臂 `0x020404`，长 0.26 本地单位；所有部件继承 `gun.scale=0.3`，并随枪模 raise/recoil/reload/sway 运动。
- **FOV 与惯性**：FPV 目标 FOV 改为 `clamp(baseFov - 4, 52, 110)`（默认 72→68）。`_updateCamera()` 用 `_fpPrevYaw/Pitch` 计算角度速度，经 `damp(…,11,dt)` 得到 `_fpSwayX`（±0.032）与 `_fpSwayY`（±0.022），分别叠加到枪模位置和 y/x/z 旋转；退出第一人称时衰减归零。相机 yaw/pitch 与命中射线不改变。
- **验证**：CDP 检查 FPV FOV=68、`_weaponEnvMap` 存在、`fpsHands.children.length=23`、`gun.rotation.y=0`、腰射 `scopeParts` 全 false、ADS 全 true 且镜内叠层出现；`geom.test`、`smoke.test`、`verify-visuals` 通过。枪口、换弹和抬枪逻辑沿用 V1.15/V1.16。

## V1.17 3DGS 实景骑行世界（PlayCanvas gsplat 嵌入）

- **渲染架构**：新增 `src/splat-world.js`，从单文件查看器提取的 `vendor/supersplat-viewer.js`（SuperSplat Viewer v1.26.2 / PlayCanvas Engine v2.19.2，MIT，见 `vendor/NOTICE-supersplat.txt`）导入 `main()`。补丁：删除文件尾自动启动代码；新增 `config.embed` 跳过 `initXr/initLocalization/initUI` 以及 `Picker/InputController/CameraManager/NavCursor/DebugPanel` 的创建；`configureCamera()` 在 embed 下把清屏色设为 `Color(0,0,0,0)`；`initCanvas()` 的像素比上限压到 1.25。运行时用 `assets/v3gs/scene.sog`（45MB，SOG v2，300 万高斯，3 阶 SH）加载，`state.readyToRender` 就绪后由游戏接管相机。
- **双画布分层**：`index.html` 在 `#scene` 之前新增 `#sky-backdrop`（512×512 2D 画布，接收 `createCampusV3` 的 `onBackground` 回调绘制天空渐变）→ `#splat-canvas`（PlayCanvas gsplat 画布，z-index 1）→ `#splat-tint`（昼夜色调罩，z-index 1）→ `#scene`（Three.js，z-index 2，`alpha:true`、`setClearColor(0,0,0,0)`、`scene.background=null`）→ `.scene-grade`。`campus-v3.js` 增加 `transparent` / `onBackground` / `setTransparent()`：透明模式下不再把天空贴图设为 `scene.background`，仍照常更新光照与雾。`main.js` 在实景启用时隐藏 `staticMeshes` 与 `treeMeshes`，仅在硬件 WebGL2 且非 `?test=1` 时自动启用（`?splat=1/0` 可强制），失败时回退并恢复 V3 背景。
- **精确配准**：对 3DGS 点云按 `(X=-x_dec, Y=-y_dec, Z=z_dec)` 得到查看器世界坐标，取 `Yview>-6` 且非绿色点栅格化为 2m 屋顶掩膜（650×650）；将 V3 建筑 footprint 栅格化为模板做 `matchTemplate`（角度×缩放×镜像全搜索），最优结果为无镜像纯旋转 `alpha=9.85°`、`scale=1.005`、`C_V3(-10,-20) → C_VIEW(500,238)`（相关系数 0.658，对应塔式建筑行与操场、图书馆、食堂位置吻合）。`splat-world.js` 的 `mapPos/mapDir` 即按此变换：`Xv = 500 + 1.005·(cosα·dx − sinα·dz)`、`Zv = 238 + 1.005·(sinα·dx + cosα·dz)`、`Yv = y + K`，其中 `K` 由 `assets/v3gs/ground.json`（20m 网格、每格 2% 分位 `Yview`、3×3 中值、缺失补 -14、范围 [-15.2,-12.8]）双线性采样得到。相机每帧读取 Three 相机世界矩阵的 `position / -Z / +Y`，映射后构建右手基 `r = norm(f×u)`、`u = r×f`，用四元数 `camera.setRotation` + `setPosition` 驱动 PlayCanvas 相机，并同步 `fov`（vertical）。
- **按需渲染**：`Viewer` 默认 `autoRender=false`，`sync()` 检测相机位姿/缩放变化后置 `app.renderNextFrame=true` 并保持 14–70 帧连续渲染（`hold`），等待 gsplat 的 LOD/排序稳定；静止时停止渲染。`#splat-canvas` 透明清屏，仅显示高斯；`viewer.global.camera.camera.clearColor` alpha 置 0。
- **昼夜与画质**：`applyDaylight(t)` 对 splat 画布写入 CSS `filter: url(#splat-sharpen) brightness() saturate() sepia()`（`#splat-sharpen` 为 3×3 卷积核 `0 -0.13 0 / -0.13 1.52 -0.13 / 0 -0.13 0`），并在 `#splat-tint` 叠暖/冷色罩：白天 1.06/1.04，黄昏 0.74/0.88 + 暖橙罩，夜晚 0.33/0.48 + 深蓝罩；与 `campus-v3` 的三套美术预设和日照滑杆同步。`game._updateCamera()` 在 `splatActive && !firstPerson && !ads` 时把第三人称机位抬高 1.9m、拉远 1.1m（俯视角度下高斯更清晰）。
- **动态层与遮挡**：Three 透明层继续绘制 `Bike`、`HostileManager`、节点光柱/圆环、瞄准标记、`FX`、枪模、雨线、浮尘、胎痕与弹孔；实景模式下隐藏 `campus-gate-sign`，全图时 `_orthoMap` 不显示（由 3DGS 航拍直接充当底层，2D 标记画布与相机投影照常叠加）。`main.js` 每帧对存活佣兵调用 `hasLineOfSight(camera, 胸口)` 控制 `root.visible`，避免被建筑遮挡的敌人显形在高斯画面之上。
- **回退路径**：`?test=1` 或 `detectHardwareGL()` 判定为 SwiftShader/llvmpipe/Software 时不加载 3DGS（`?splat=1` 可强制、`?splat=0` 禁用），使用原 V3 网格与 `_orthoMap` 正射全图；`createSplatWorld` 45 秒超时或异常时恢复 `setTransparent(false)`。
- **验证**：`node tests/geom.test.mjs`、`npm run test:smoke`、`npm run test:visuals`（0 控制台报错）、`npm run test:shots` 全部通过（走 V3 回退路径）；硬件 GPU 探针以 `?splat=1` 确认加载 3 秒、菜单/骑行/全图/午后/黄昏/夜晚切换正常、`staticHidden=true`、全图时 `orthoVis=false`、无控制台错误，并生成 `docs/screenshots/splat-*.png`。

## V1.16 第一人称换弹动画与枪口特效对齐

- **换弹状态**：`_buildWeaponView()` 取得 `gun.getObjectByName('Magazine')` 并保存 `magNode`/`magBase`（基准位置、旋转）。`_updateCamera()` 在视图模型动画末尾读取 `reloadTimer/reloadTotal` 得 `rl=1-reloadTimer/reloadTotal`：`tilt=sin(π·rl)` 驱动枪身 x/y/z 偏移与 X/Z 旋转（下压、倾斜），`dropT=sin(π·clamp((rl-0.1)/0.48))` 驱动弹匣沿 -Y 拉出 0.58 单位并微旋，随后自动回位。换弹结束时 `rl=-1`，弹匣位置/旋转逐帧恢复基准，`reloadTimer` 归零与 `_updateWeapons()` 的补弹逻辑保持一致。
- **枪口世界坐标**：`_fireRifle()` 在 `fpShot=aiming||(firstPerson&&playing)` 且 `weaponView.visible` 时，先 `weaponView.updateMatrixWorld(true)`，再用 `weaponFlash.getWorldPosition(_muzzleTmp)` 取得真实消音器前端的世界坐标；该坐标用于 `fx.muzzle`、`fx.tracer`、枪口火星/轻烟粒子、`muzzleLight` 与枪口焰位置。准星命中仍使用相机原点和相机方向，不改变射击弹道，只让视觉枪口与屏幕准星各自保持正确。
- **口径**：第一人称枪口到相机实测约 1.06m；开火时 `viewKick`、`muzzleFlash`、`_flashScale`、`_flashRot` 与枪口补光同步；`_flashRot` 同时写入两层枪口焰的 `SpriteMaterial.rotation`。
- **验证**：CDP 在换弹中测到弹匣从 `(0,-0.2,-0.31)` 下移至 `(0,-0.49,-0.35)`、枪身倾斜并在计时结束后回到 `(0,-0.2,-0.31)`；`geom.test`、`smoke.test`、`verify-visuals` 均通过。

## V1.15 第一人称枪模与开火反馈

- **枪模朝向与持枪位**：`_buildWeaponView()` 不再使用 `rotation.y=π`；M4A1 模型枪管位于本地 `-Z`（MuzzleDevice z=-1.205、Suppressor 前端约 z=-1.53），改为 `gun.rotation.set(0.045, 0, -0.015)`、`gun.position.set(0.13, -0.14, -0.62)`，从后方可看到枪托→机匣→瞄具→枪管的正确前向透视；隐藏模型自带的 `SpareMagazine`（原本悬在枪身外，形成多余黑色物件）。`weaponViewBase` 保存该基线，`_updateCamera()` 在其上叠加抬枪/后坐/呼吸偏移。
- **材质与持枪补光**：构建枪模时对副本材质做 `metalness=min(原值,0.72)`、`roughness=max(原值,0.32)`、`color*=1.08` 并整体克隆（不污染世界/敌方枪模）；`weaponView` 内新增三盏 PointLight：冷白主光 1.5@(0.04,0.13,0.08)、暖侧缘光 0.85@(-0.35,0.1,0.12)、冷轮廓光 0.55@(0.22,-0.06,-0.25)，解决无环境贴图时金属材质近乎纯黑的问题。
- **枪口焰视图模型**：`_makeMuzzleFlashTexture()` 生成 256² 星形渐隐贴图；在 gun 本地 `(0,0.03,-1.56)`（消音器前端）挂 `flashGroup`，含外层橙色 Sprite（scale 0.68, opacity 0.7）和核心白热 Sprite（scale 0.32, opacity 0.95），均为 `AdditiveBlending`、`depthWrite=false`、`toneMapped=false`。`_updateCamera()` 在 `muzzleFlash>0.03 && (ads||fpNow)` 时显示，并按 `_flashScale`/`_flashRot` 随机旋转缩放；`_fireRifle()` 每次开火重置 `muzzleFlash=1` 与随机种子。
- **抬枪与后坐**：新增字段 `viewRaise`（默认1，切入/以第一人称开局时置0）、`viewKick`（每次开火 +1，上限2）。`_updateCamera()` 对两者做 `damp()`；`viewRaise` 用下方偏移（y-0.38、z+0.16）和负向 X 旋转（-0.58）实现抬枪，约 0.3 秒归位；`viewKick` 产生 z+0.05、y+0.012、x 抖动与 X/Z 旋转的快速后坐。`_toggleFirstPerson()` 更新 viewRaise 并调用 `audio.weaponRaise()/weaponLower()`。
- **开火特效**：`_fireRifle()` 定义 `fpShot = aiming || (firstPerson && state==='playing')`：从镜头前方出膛、设置 `viewKick`/`_flashScale`/`_flashRot`，在 `fx.muzzle` 之后追加 3 颗金色火星粒子（高速前向+随机横向、重力 -4.2）和 1 团低透明度轻烟粒子；第一人称/开镜的开火镜头震动由 0.045 提升到 0.085。视图模型加入以 `sin` 驱动的呼吸/速度轻摆与开火高频抖动。
- **音效**：`audio.js → shoot()` 原有噪声/振荡器分层外增加 `t` 时刻高频撕裂与 `t+0.045` 的枪机金属声；新增 `weaponRaise()`（带通+三角波+高频轻碰）与 `weaponLower()`（低通+下降三角波）。
- **验证**：CDP 实测 `rotation.y=0`、`SpareMagazine.visible=false`、初始 `viewRaise=0` 并在 30 帧后到达 1、开火后 `muzzleFlash=1`、`viewKick=1`、`weaponFlash.visible=true`；ADS 仍进入镜内且 FOV≈26；`geom.test`、`smoke.test`、`verify-visuals` 全部通过。截图：`fpv.png`、`fpv-fire.png`。

## V1.14 第一人称与新手引导

- **设置与输入**：`SETTINGS_DEFAULT` 增加 `firstPerson:false`、`tutorialDone:false`；`KEYMAP_DEFAULT` 增加 `view:'KeyF'`，`KEY_LABELS` 增加「第一 / 第三人称」，设置面板的按键重绑定列表自动出现该项。`Game` 构造时读取 `this.firstPerson = !!settings.firstPerson`；`_updateWeapons()` 用 `input.consume(keys.view || 'KeyF')` 调用 `_toggleFirstPerson()`，与 <kbd>Q</kbd> 等单击动作使用同一输入通道。
- **第一人称相机**（`game.js`）：`_updateCamera()` 增加 `fpNow = firstPerson && state==='playing'` 与 `closeView = aiming || fpNow`；第一人称目标机位为 `p.pos + (-back*0.12 + right*0.06, 0.6, ...)`，使用与开镜相同的 20/s 相机收敛且跳过第三人称避障；FOV 仍为 `ads ? SCOPE_FOV : baseFov`；倾斜/动态 FOV 收敛按 `fpNow` 单独处理。`_applyViewVisibility()` 统一控制骑手/摩托隐藏与枪模显示（`player.root.visible = !(aiming || fp)`，`weaponView.visible = aiming || fp`）；`_setAiming()`、`_updateCamera()` 末尾与 `tick()` 顶部都调用它，确保菜单、巡览、失败、暂停恢复时不会残留第一人称枪模或隐藏模型。`_toggleFirstPerson()` 更新设置、保存、设 `camInit=false` 立即吸附相机，并显示当前视角提示横幅。
- **第一人称开火**：`_fireRifle()` 在 `aiming || (firstPerson && state==='playing')` 时把枪口/弹道起点放到相机前方，避免使用已隐藏骑手的骨骼枪口。`_updateWeapons()` 使用当前 `settings.keys.view`；控制条、快捷按键、操作说明与引导文案均实时读取重绑定后的按键。
- **第一人称遮挡处理**：`_updateNodeVisuals()` 在 `fpNow` 且距离节点 <10m 时隐藏 `ring/inner/beam/glow`（保留 HUD 交互提示），撤离点光束在距离 <14m 时隐藏；离开范围后逐帧恢复。修复第一人称贴近电源时透明光柱占满屏幕的问题。
- **新手引导**：`startRun()` 在设置 `tutorialActive = forceTutorial || !settings.tutorialDone`，并调用 `_showTutorialCoach()`（重置步骤、渲染 01/04）。`_tutorialContent(step)` 生成四步内容：0 穿过校门（当前 forward 键 + 鼠标）、1 开火（鼠标左键 + aim/view/reload 当前绑定键）、2 前往最近电源（back/up/interact 当前绑定键，`_nextTarget()` 给出 target.short）、3 继续剩余节点或回正门（M/interact 或仅 interact）；所有 <kbd> 键帽根据 `KEYMAP` 动态生成。`_updateTutorial()` 在 `tick()` 顶部调用：状态为 playing 时按 `introActive`、`run.shots>0`、`_activeCount()>=1` 依次推进步骤；步骤 2 的签名包含 `_nextTarget().short`、activeCount、extractionUnlocked，节点/目标变化时低频刷新 DOM；达到步骤 3 时即写入 `tutorialDone=true`（避免中途退出后重复基础教学），但仍然保留最终撤离提示。`_finishTutorial(skipped,silent)` 在跳过、结果/失败状态结束引导；`K` 经 `input.consume('KeyK')` 跳过，`#tut-skip` 按钮提供点击入口。
- **引导入口与样式**：主菜单新增 `#btn-tutorial` 调 `startTutorialRun()`（`_forceTutorial=true` 后开始标准开局）；`#tutorial-coach` 固定在 HUD 底部 `bottom:172px`（避开 `bottom:106px` 的交互提示和 `bottom:20px` 的按键条），含标题、步骤、按键、进度条与跳过按钮；≤900px 时布局收窄。操作说明顶部新增 `.howto-block.quick` 四步速查块。`#control-hint`、`.start-keys` 增加 <kbd>F</kbd> 提示。
- **验证**：CDP 实测引导步骤 0→1→2→3、K 跳过、按钮跳过、完成状态持久化与重看、引导步骤中目标名称随节点切换；第一人称切换前后 `player.root.visible` / `weaponView.visible` / 相机位置（y≈1.75）/ FOV 正确，按 V 时 FOV 收窄到 3× 镜并显示镜内叠层，节点光柱在贴近时隐藏；`geom.test`、`smoke.test`、`verify-visuals` 全部通过。

## V1.13 校园巡礼 / 美术预设 / 正门开场

- **主菜单校园宣传片**：`config.js` 新增 `MENU_SHOTS`（gate / library / west / canteen / overview 五镜头，每镜头含 `from/to/lookFrom/lookTo/fov/duration/label`）。`game.js → _updateMenuCamera()` 按总时长取模定位镜头，镜头内线性推进位置/观察点与 FOV；`_setMenuFilmLabel()` 更新 `#menu-film-label`、`#menu-film-index` 并重放 `swap` 入场动画。`enterMenu()` 重置 `menuTime` 与 `_menuShotIndex` 并立即写首镜头标签。转场为硬切，单轮约 29.6s。
- **三套美术预设**：`config.js` 新增 `ART_PRESETS`（noon/dusk/night，daylight=1/0.5/0，默认 dusk）。`campus-v3.js` 把原 `applyDaylight()` 拆为 `applyDaylightBase(t)` + 公开包装；新增 `ART_LOOKS` 与 `applyArtPreset(name)`，在基础插值后独立覆盖：太阳色温/强度/方位（正午 -520,800,600；黄昏 -760,210,520；夜间 300,620,-380）、半球光色与强度、补光、环境光、曝光（0.93/1.04/1.20）、雾 near/far、窗灯 emissive。内置 `activePreset` 避免滑杆与预设切换时的缓存误跳过。
- **预设接入**：`game.js → _applyDaylight()` 优先调用 `world.applyArtPreset(preset)`，自定义或外部直接改 `settings.daylight` 时自动回退 `applyDaylight()` 并切 `artPreset='custom'`；同步星月、骑手/佣兵光照、HUD `daylight` 类与 `body.dataset.artPreset`，供 CSS `.scene-grade` 加最后一层预设色调。`_setArtPreset(name)` 写设置、保存并 `_syncSettingsUI()`；`_loadSettings()` 把旧的默认白天（daylight=1）迁移到黄昏，旧的自定义日照保留为 custom；`_tourSetDaylight()` 走 custom，巡览 `1/2/3` 直接走预设。
- **正门开场**：`config.js` 新增 `START_GATE = { x:-167.5, z:242, y:1.15, yaw:0, pitch:-0.04 }`。`game._resetRunState(startAtGate)` 在开局将骑手放在正门外、跳过前哨巡逻并设置 `introActive=true`、`hostiles.ceasefire=true`；`startRun()` 改为 `_resetRunState(true)`。`HostileManager.update()` 在 `ceasefire` 时仅推进 mixer 并返回，红方不探测、不移动、不开火。`_updateCampusIntro()` 在地面箭头上播放脉冲，并在 `player.pos.z < GATE.z - 1.5` 时调用 `_beginCampusMission()`：恢复停火、生成前哨巡逻、显示“进入校园”横幅并切换导航到下一节点；`retryFromCheckpoint()` 明确清除 intro/ceasefire。
- **引导与校名牌**：`_buildIntroRoute()` 用 ShapeGeometry 生成 6 个箭头（z=238.5→216.5，x=GATE.x，y=0.14，末个青色其余橙色）叠加在地面；`_buildCampusGateSign()` 用 CanvasTexture 生成 2048×336 的米白底深红字校名牌，朝 +Z 的平面 19.5×3.2m，位于 (GATE.x, 7.5, 230.98)，覆盖原 V3 校门匾额从校外看被镜像的文字（从校内侧看背面仍被背面剔除）。`hud.js` 的顶部导航支持 `guide.kind='intro'`，标题为「穿过正门 · 进入校园」，小地图导航线与校门标记按目标高亮；`#intro-card` 显示校名并 5.8s 淡出。
- **装甲指挥车升级**：`HOSTILE_KINDS.command.scale` 1.2→1.38（HP 900 不变）；`_makeCommandModel()` 新增侧裙、前撞角、双排气、旋转雷达组与顶部指挥灯材质。`_commandUpdate()` 用实际位移方向设置车体 yaw，炮塔 `turretYaw = wrap(targetYaw - hullYaw)` 独立追踪玩家；在开火前同步 root/turret 矩阵，并以 `z.gfx.turret.position.z` 做后坐回弹；update 分支推进雷达旋转与 beaconMat 发光脉冲。
- **佣兵边打边动**：`hostiles.js` 新增 `_infantryMove()`，在 `aim`、`shoot` 两态下对非骑手/非指挥车单位调用：根据距离选择推进/保持/后撤径向分量，叠加随时间变化的侧移分量；按 kind 使用 86%(runner)/55%(elite)/36%(sniper)/68%(walker) 速度系数，`_moveGround()` 受阻时退回流场方向，移动后 `_face()` 锁定玩家并切到 `aim_run`。骑手使用 `_riderMove()`，指挥车使用 `_commandUpdate()`。
- **验证**：CDP 探针检查五镜头/场记牌、三套预设与设置滑杆同步、正门外不受伤、过门停火解除且前哨+3、指挥车车体/炮塔独立角与雷达旋转、佣兵瞄准态位移约 2.6m；`node tests/geom.test.mjs`、`node tests/smoke.mjs`、`node tests/verify-visuals.mjs` 全部通过。

## V1.12 3DGS 高斯泼溅实景底图

- **素材评估**：源文件为 SuperSplat Viewer 单文件导出（内嵌 `scene.sog`，`splat-transform v2.5.1` 生成，版本 2，count=3,000,000，SH bands=3）；其渲染实体带 `setLocalEulerAngles(0,0,180)` 变换，视口/HUD 所用的实际世界坐标为解码坐标绕 Z 轴旋转 180°。该素材本质是航拍/斜拍采集：全/远景（80–400m）效果出色，但 300 万点铺在约 1km² 上约 2.5–4 点/m²，贴地 2m 视角会稀疏发糊，且光照为 2022.08 白天烘焙、无法随游戏昼夜变化；因此不直接替换 V3 玩场景观（保留 V3 网格、碰撞、昼夜与材质），仅将其烘焙为正射底图用于俯视类界面。
- **离线烘焙**（产出 `assets/v3gs/campus_ortho.jpg`，2048×1152）：读取 `means_l/means_u` 按 `n=(l+u*256)/65535` 还原并做 `sign(v)*(exp(|v|)-1)` 反变换；`scales` 按 codebook 索引后取 `exp(logS)`；`quats` 按 mode 字节 `252..255` 还原缺失分量；`sh0` 颜色 `0.5 + codebook*SH_C0`、透明度 `a/255`。拟合 V3→3DGS 变换：以东西操场草坪中心 `(-415.5,-43)` 对齐到 3DGS 测得中心 `(-116.4,147.9)`，旋转 171°、缩放 1.005、再偏移 `(0,-4)` 并经轮廓叠加微调；将校园边界 `[-484,454]×[-274,254]` 内的点双线性泼溅累加到 2048×1152 像素，空洞用 `cv2.inpaint` 修补、轻锐化并做小幅对比度提升后导出 JPEG（约 1.4MB）。
- **全图地面层**（`game.js`）：`_loadOrthoMapLayer()` 用 `TextureLoader` 异步载入底图（sRGB、`flipY=false`、各向异性 8），创建 `PlaneGeometry(938,528)` 绕 X 轴放平，材质 `MeshStandardMaterial`（roughness 0.94、`polygonOffset -2/-2`）位于 `y=0.07`，`renderOrder=1`，默认隐藏；`openMap()` 置可见、`closeMap()` 隐藏（允许失败时静默回退 V3 地面）。全图俯视时 V3 三维建筑与树木仍叠加在实景地面之上，雾参数按原有逻辑推远。
- **小地图底图**（`hud.js`）：构造时载入同一 JPEG；`_drawMinimap()` 检测 `complete && naturalWidth>0` 后在边界路径裁剪内按 `BBOX × mapT.scale` 绘制底图，叠加 `rgba(3,14,22,0.30)` 暗色战术滤镜与亮青边界描边，然后照原顺序绘制节点、校门、导航线、弹药包、佣兵与玩家箭头；未加载完成时走原矢量绘制分支。
- **验证**：`npm test`、`npm run test:smoke`、`npm run test:visuals`（0 控制台报错）、`npm run test:shots` 通过；硬件 GPU（RTX 5070 / D3D11）探针确认 `_orthoMap` 在 `state === 'map'` 时可见、返回骑行后隐藏，`_minimapOrtho.complete === true`，小地图与全图截图均正常。

## V1.11 电影感开屏与大厅视觉强化

- **开屏结构**：`#boot` 的 `.boot-inner` 改为左右两栏（`minmax(0,1.02fr) minmax(0,.98fr)`，宽度 `min(1240px,92vw)`）；`.boot-copy` 放品牌、渐变标题、tagline、状态/进度与统计；`.boot-visual` 放 `.boot-map`。原 `#boot-progress` / `#boot-status` 仍由 `setBoot()` 驱动。
- **校园行动路线图**：`index.html` 内联 SVG `boot-map-svg`（`viewBox 0 0 620 420`）包含网格 pattern、12 个半透明建筑占地、3 条等高线虚线、路线 `boot-route-line`、4 个 `.bm-node`（脉冲/光晕/圆环/核心）及节点标签、指北针；四站坐标为正门 (88,328)、西操场 (206,250)、图书馆前 (350,162)、学二食堂 (508,96)，路线用三次贝塞尔连接。CSS 用 `stroke-dasharray/dashoffset` 的 `bootRouteDraw` 做渐绘，节点用 `bmPulse` 做缩放呼吸；`.boot-map-head/foot` 提供「CAMPUS OPS MAP / 校园行动路线」「STDU · 01」「932 × 628m」等标签。
- **开屏视觉**：`.boot` 背景叠加右上暖橙、左上冷青径向光；标题「铁大」为 `linear-gradient(180deg,#fff,#dff5ff,#9cc6d6)` 文字裁切，「铁骑」为 `#ffe2ac→#ffac4d→#e76917`；进度条与标题/说明分期 `bootRise` 入场。`boot` 在 >980px 显示路线图，≤980px 单列并隐藏 `.boot-visual`；原有淡出与 520ms `.hidden` 兜底保留。
- **大厅视觉**：`.start::before` 增加冷暖分区径向光与顶部/底部暗部；`.start-copy h1` 与 `span` 改为渐变文字（`background-clip:text` + `filter: drop-shadow`）；`.start-main` 增加四角框线（≤900px 隐藏）；`.start-top` 增加细分隔线。
- **信息卡强化**：`.start-brief.lobby-panel` 改为多层玻璃（深色渐变 + 更高模糊 + 内高光 + 暖色外发光），`::before` 增加暖/冷角光与细扫描线底纹；标签与统计数字分别使用暖金/冷青/浅绿；蓝色/橙色/绿色分区；主按钮 `::after` 提供悬停扫光（z-index 位于文字下）。
- **滚动修复**：初版全屏旋转 `.start::after` 光带会把 scrollHeight 撑到 1149px；已移除该伪元素，并保留 `.start { overflow-y:auto }` 供小屏内容滚动；1440×900 / 1280×800 恢复一屏显示。`.scene-grade` 同时追加轻微的暖橙/冷蓝分离色调。
- **验证**：CDP 检查大厅与开屏布局、滚动高度、信息卡高度、渐变标题生效与标签快捷键；更新 `boot.png` / `start.png` 截图；`geom.test` 与 `smoke.test` 通过。

## V1.10 启动画面、校园大厅与地图说明

- **启动层结构**（`index.html`）：`#boot` 增加 `.boot-grid`、`.boot-glow`、`.boot-topline`（`学生自研 · 持续完善中` 徽标 + 学校英文名）、`.boot-tagline`（校园地图/枪战小游戏说明）、`.boot-foot`（114 栋 / 255 棵 / 932×628m）与 `.boot-scan`；原有 `#boot-progress`、`#boot-status` 保持不动，仍由 `main.js → setBoot()` 驱动。
- **启动淡出**：`main.js` 与 `index.html` 的内联致命错误处理改用 `.boot.is-done`，CSS 负责 `opacity/visibility` 淡出；`main.js` 在 520ms 后追加 `.hidden` 作为兜底，避免无动画环境、后台标签页或合成器暂停时启动层继续覆盖 UI。`showFatal()` 直接同时加 `is-done` 与 `hidden`。
- **大厅信息卡**：`<aside class="start-brief lobby-panel">` 改为双标签页：`#lobby-tab-about` / `#lobby-tab-brief`，对应 `#lobby-panel-about` / `#lobby-panel-brief`（`role=tab`、`aria-selected`、`aria-controls`、`hidden`）。「关于这张地图」默认打开，包含学生自研、持续完善、校本部地图、新生认路与校园关注说明，以及 114 / 932×628m / 255 数据；「任务简报」保留目标/撤离/终局/威胁/自由与图例，终局行更新为装甲指挥车与 60 秒窗口。
- **标签交互**（`game.js`）：新增 `_setLobbyTab(name)` 同步 active、`aria-selected`、`tabIndex`、面板 `hidden` 类与属性；`_bindUI()` 绑定点击与 `ArrowLeft/ArrowRight/Home/End` 键盘切换；鼠标点击标签后若 `event.detail > 0` 调用 `blur()`，避免焦点停留在标签上导致 `Enter` 不触发开战。`enterMenu()` 显示大厅后把标签重置到「关于这张地图」。
- **大厅快捷键**：`_bindGlobalKeys()` 的 `state === 'menu'` 分支支持 `Enter`/`NumpadEnter`（无按钮聚焦时）启动、`T` 校园巡览、`H` 操作说明；带 Ctrl/Meta/Alt 时不接管。设置/说明弹窗打开时仅让 `Escape` 走原有关闭流程，其它按键不触发大厅快捷键。
- **样式与动效**：追加 V1.10 CSS：启动网格透视/扫描线/徽标、标题/正文 `bootRise` 入场；大厅标题缩小到 `clamp(68px,10.2vw,160px)` 并增加上间距，右侧信息卡 `clamp(360px,31vw,440px)`；加入 `.start-pills`、`.start-purpose`、`.start-keys`、`.start-note` 快捷键、`.lobby-tabs`、`.lobby-tab-panel` 等。`.start` 改为纵向可滚动；≤1180px 收窄信息卡，≤900px 改为纵向布局并保留信息卡，≤640px 缩小标题/隐藏启动层英文名；`prefers-reduced-motion` 关闭全部 V1.10 动画。
- **验证**：CDP 在 1440×900、1280×800、960×600、390×844 下确认无横向溢出且信息卡不丢失；标签点击/方向键切换、`Enter` 开战、`T` 巡览、`H` 打开操作说明/`Esc` 关闭均通过；`node tests/geom.test.mjs` 与 `node tests/smoke.mjs` 保持通过。

## V1.9.1 修复：贴身目标命中

- **成因**：第三人称相机位于骑手右后方 0.7m，准星射线与车身中轴平行但右偏 0.7m；敌人贴近车头（约 1m 内）时射线从其右侧掠过，且鼠标转动时相机绕骑手公转，屏幕准星对近距离目标存在强视差。开镜（V）时相机前移到骑手前方 0.24m、高度 1.65m，敌人贴近到约 1m 内时射线起点落入命中圆柱/球体，旧求交只取入射根且要求 `t > 0.5`，导致整发子弹被判定为未命中。
- **通用求交**（`game.js` 顶部）：新增 `raySphereT(origin, dir, cx, cy, cz, r, maxDist)` 与 `rayVerticalCylinderT(origin, dir, cx, cz, r, ymin, ymax, maxDist)`。球体取两根中有效最近距离，起点在球内时取 `HIT_T_MIN = 0.02`；竖直圆柱分别求 XZ 圆柱区间与 Y 高度区间取交集，等价于带上下端面的实体圆柱，起点在体内时仍可命中。`_raycastHostile()` 改用这两个函数，指挥车沿用 `2.15*scale` 半径、`3.3*scale` 高度。
- **贴身补偿**（`_raycastShot(origin, dir, maxDist)`）：保留准星射线命中为主；另从骑手位置（`p.pos.y + POINT_BLANK_HEIGHT 0.35`）沿同一方向 `dir` 以 `POINT_BLANK_RANGE`（3.2m）做一次近距求交。若近距命中比主命中更近，再用 `raycastWorld` 对骑手→目标做遮挡检查，通过后把近距 `t` 按骑手与相机在射线方向上的投影换算到准星射线距离返回。`_fireRifle()` 与 `_updateAimMarker()` 都改用 `_raycastShot()`，准星命中标记、弹道终点、伤害数字位置保持一致。中远距离（>3.2m）仍只使用准星射线，不自瞄。
- **回归**：冒烟测试新增 3b：车头前 0.6m 的敌人用第三人称（仅压俯角、不修正右肩横偏）开火应命中；开镜 0.5m 贴脸（相机距敌 0.24m，位于命中圆柱内）开火应命中。探针验证开镜 0.3–5m、第三人称正前 0.3–3m 均命中，30m 横向偏移 1.5m 不命中（无自瞄），控制台 0 报错。

## V1.9 终局装甲指挥车与节点战术差异化

- **终局 Boss**：`HOSTILE_KINDS.command`（900 HP / 7.2m/s / 78m / 3×9 伤害 / 命中率 0.5 / 2500 分 / 备弹 40，`scale=1.2`）。`_makeCommandModel()` 用程序化几何构建装甲卡车、车轮、车灯、炮塔、炮管与独立 `muzzle`，并注册 `flashMats` 供受击闪红；`_makeHostile()` 对 command **不创建 AnimationMixer**（士兵动画的位移轨道会把纯程序化车体抬高），并把上限临时放宽 1 个名额，保证 32 人上限时 Boss 仍能出生。`spawnCommandVehicle(player)` 从玩家 48–96m 内、能看见玩家的可行走格中选点，优先 LOS；已存在存活指挥车时不重复生成。
- **Boss AI**：`update()` 在通用 LOS/distance 计算后为 command 分出独立分支 `_commandUpdate()`；远距离或无 LOS 时沿流场用 `_moveRiderStep()` 以 1.25×速度接近，有 LOS 时在 24–52m 侧向绕行（过近时后撤并提速），并始终 `_face()` 玩家。开火使用独立的 `burstLeft/shotTimer`：冷却结束后先进 0.85s 瞄准，再以 0.22s 间隔三连发（`_fireAtPlayer()` 走炮塔 `muzzle`），冷却包含整轮射击时间；失去 LOS 时取消未打完的连发。`damage()` 的硬直/击退沿用；`Game._raycastHostile()` 对 command 使用放大圆柱（半径 `2.15*scale`、高度 `3.3*scale`、不可爆头），普通命中即可扣血。
- **击毁奖励**：`Game._handleKill()` 对 command 追加「装甲指挥车已击毁」横幅、+2500 分（受连杀/过载倍率影响）与无线电台提示，并照常掉落 40 发弹药包；`HUD` 的 `#boss-panel` 在存活时显示名称/血条，死亡后转为「已击毁」。
- **60 秒撤离窗口**：`CFG.EXTRACT_WINDOW=60`（来自 OBJECTIVE）。`_updateInteractions()` 进入 `GATE_RADIUS` 后调用 `_startExtractWindow()`，设 `extractWindowActive=true/extractTimer=60`，播报横幅与电台；`tick()` 在 `_updateInteractions()` 之后调用 `_updateExtractWindow(dt)` 倒计时，归零时写入 `failReasonOverride` 并 `_enterFailAnim(null)`；`_enterFailed()` 优先显示该原因。正常按住 E 完成 `_completeMission()` 时跳过后续倒计时。`_chooseUpgrade()` 的第三节点分支先 `spawnCommandVehicle()` 再生成撤离增援/骑手，并在所有清理/重试路径重置窗口状态；`retryFromCheckpoint()` 在 3 节点已完成时重新生成指挥车。
- **Boss HUD**：`index.html` 在 HUD 顶部加入 `#boss-panel`（`#boss-name`、`#boss-hp-text`、`#boss-hp-fill`、`#boss-timer`、`#boss-sub`）；`Game._updateBossPanel()` 在 tick 顶部按存活 command 或 `extractWindowActive` 更新，展示血量百分比、撤离倒计时和「到达正门开启撤离窗口」提示；`state` 非 playing/paused/upgrade 或两者都不存在时隐藏。CSS 位于 `styles.css` 的 `.boss-panel`、`.boss-hp`、`.boss-timer.danger` 等规则。
- **节点差异化**：`REINFORCEMENTS.byNode` 为 `west/library/canteen` 各提供三档编成；`spawnReinforcements()` 优先取 `byNode[node.id]`，并按 `NODES[].snipers` 循环生成狙击手（library=2，其余 1）。`NODES[]` 新增 `tacticLabel/radio/snipers/riders`；`_updateInteractions()` 的节点触发分支在 `riders>0`（学二食堂）时调用 `spawnPursuitRiders(p, riders)`，横幅显示战术标签、电台改用节点专属台词。
- **验证**：冒烟测试覆盖三节点、模块选择、60 秒窗口内的正常撤离；CDP 探针覆盖指挥车生成/AI 移动与炮击/受击射线/击毁 +2500/检查点重生与窗口重置、图书馆 2 狙击手、学二食堂触发骑手、HUD 指挥车面板与窗口超时失败原因。`boss.png` 已加入 README。

## V1.8 质感强化：校色 / 电影感叠层 / 动态细节

- **材质校色**（`campus-v3.js`）：`TEX_TINT` 对三张图集材质整体微调（`facades` 0.95/0.94/0.92、`campus` 0.86/0.88/0.86、`site` 0.82/0.87/0.80），`COLOR_TINT` 对纯色材质按名调色（沥青压暗并偏冷、浅灰方砖/花岗石/米白石材小幅压暗、园路砂岩偏暖、绿篱/麦冬草坪/人造草加深并提高绿通道、底座石灰岩与朱红漆收敛）。图集材质统一写入 `color`，纯色材质颜色与 tint 相乘后 `setRGB`；白天不再一片惨白，路面、白墙与绿化形成层次。
- **画面叠层**（`index.html` + `styles.css`）：画布之后新增 `.scene-grade`——径向暗角（`rgba(4,7,10,0.5)` 边缘）+ `::after` 内联 SVG `feTurbulence` 噪点作为轻量胶片颗粒，`pointer-events:none` 不拦截操作；`#hud` 内新增 `.speed-fx`——`repeating-conic-gradient` + `radial-gradient` 中心镂空遮罩构成放射状速度线，`.blue` 变体供超速（overdrive）使用。
- **速度线联动**（`hud.js`）：`update(snapshot)` 根据 `player.boosting` / `overdrive` / 速度阈值计算目标不透明度（约 0.55 上限），每帧插值写入 `speedFx.style.opacity`，并切换 `.blue` 类。
- **浮尘粒子**（`game.js`）：`_initMotes()` 在相机周围创建 90 点 `THREE.Points`（`getSoftDotTexture()`，AdditiveBlending，`fog:false`）；`_updateMotes(dt)` 在 `tick()` 开头更新位置（围绕相机的立方体循环包裹 + 缓慢扰动）与透明度（白天约 0.36、夜晚减弱、雨天 ×0.35）。
- **漂移胎痕**（`game.js`）：`_spawnSkid()` 用共享的 `PlaneGeometry(0.15, 0.5)`（绕 X 轴放平）生成深色半透明 `MeshBasicMaterial` 胎痕（`polygonOffset` 避免与路面共面闪烁），贴在路面高度 y=0.165，朝向沿车身 yaw；每条独立材质，寿命 11 秒并随 `age` 线性淡出，超过 120 条时移除最早一条并释放材质。漂移/手刹块中 `_skidSpawnAcc >= 0.28` 时在后轮两侧偏移 ±0.13m 交替生成；`_updateSkids(dt)` 每帧推进年龄、淡出并回收过期胎痕。
- **连杀里程碑**（`game.js`）：`_handleKill()` 在 `run.combo` 达到 3 / 5 / 8 时分别弹出「三连击」「五连杀」「无人可挡 · 8 连杀」横幅（通过 `_banner()`），不影响原有的连杀倍率提示。
- **截图脚本修复**（`tests/capture-final.mjs`）：结算段落在 `state === 'upgrade'` 时调用 `_chooseUpgrade(0)` 关闭 V1.6 模块弹窗，使 `result.png` 正确捕获「撤离成功」结算界面。
- **回归**：`npm test`、`npm run test:smoke`、`npm run test:visuals`（0 控制台错误）、`npm run test:shots` 全部通过；专项探针验证氮气时 `#speed-fx` 不透明度 0→0.55、松键后归 0，漂移生成 16 组胎痕，三连击横幅出现，浮尘粒子 90 颗。

## V1.7 交互打磨：模块选择 / 构筑查看 / 全图平移

- **模块弹窗键盘化**：`_openUpgradeChoice()` 渲染后通过 `requestAnimationFrame` 聚焦第一张 `.upgrade-card`；`_chooseUpgrade()` 关闭时 `blur()` 当前焦点。`_bindGlobalKeys()` 的 `upgrade` 分支支持 `Digit1-3`/`Numpad1-3`，方向键或 Tab/Shift+Tab 在卡片数组内取模循环（焦点留在弹窗内），Enter/NumpadEnter/空格直接调用 `_chooseUpgrade(current >= 0 ? current : 0)`，Esc 仅阻止默认行为。卡片按钮本身仍保留原生 click。
- **构筑摘要**：新增 `_renderBuildSummary(elId, label)`，用 `run.upgradeIds` 映射 `UPGRADES` 生成 `.build-summary`/`.build-chip`；`#upgrade-owned` 在每次开弹窗时显示「本局已获」，`#pause-build` 在 `pause()` 时刷新；无模块时显示「尚未选择」。`pause()` 的 `requestAnimationFrame` 将焦点放到 `#btn-resume`。
- **弹窗语义/样式**：`#upgrade-screen` 增加 `role="dialog" aria-modal="true" aria-labelledby="upgrade-title"`；`.upgrade-owned` 与 `.build-summary` 采用可换行的模块色签；`.upgrade-card` 将 `:focus` 与 `:hover/:focus-visible` 合并为同一抬升/描边/光晕并加 `:active` 按压反馈。
- **全图平移**：`_mapPan(dx, dy)` 按当前 yaw 求地面 forward/right，再用 `2 * dist * tan(fov/2) / innerHeight` 换算世界/像素，把本次位移映射到 `_mapView.cx/cz` 并夹在 `CAMPUS.bbox ± 140m`。`_bindMapControls()` 的 `pointerdown` 区分两类拖动：左键旋转；`Shift+左键` 或中键设 `mode:'pan'`；`pointermove` 按 `mode` 调用 `_mapPan()` 并刷新地图相机。地图键盘分支新增方向键平移（←步长 48px，右键相应反向）。
- **提示校对**：`index.html` 地图提示由未实现的「右键平移/点击建筑/T/V/Q/E/L」改为实际可用的「左键旋转 · Shift+左键 / 中键 / 方向键 平移 · 滚轮缩放」与「R 复位 · +/- 缩放 · M/Esc 关闭」。

## V1.6 节点模块三选一

- **模块池**（`config.js`）：`UPGRADES` 由 3 项扩至 6 项，新增 `damage`（`run.upgrades.damage += 0.12`）、`reload`（`run.upgrades.reload += 0.18`）、`regen`（`run.upgrades.regen += 1`），并为每项加 `tag`/`tone` 供卡片着色。`_blankRun()` 加入 `upgradeIds: []`；`retryFromCheckpoint()` 同时保留 `run.upgrades` 与 `run.upgradeIds`。
- **节点流程**：`_activateNode()` 不再直接套用 `UPGRADES[before]`，改为完成节点激活/计分/回血/视觉更新后调用 `_openUpgradeChoice({ doneCount, nextHint })`。`_rollUpgradeChoices()` 从未选 ID 中洗牌取 3 项（测试模式按原顺序取前 3 项）；`_openUpgradeChoice()` 渲染 `#upgrade-cards` 的三张 `.upgrade-card`，把 `state` 设为 `upgrade`、禁用输入、`input.exitLock()`、将引擎怠速并显示 `#upgrade-screen`；引擎音乐继续。
- **选择与恢复**：`_chooseUpgrade(index)` 应用 `choice.apply(run)`、记录 `upgradeIds`、关闭弹层、恢复 `state='playing'`/输入/指针锁并播放升级音效；前两节点用 HUD 横幅显示所选模块与下一目标。第三节点延迟到选完后再设置 `extractionUnlocked/extractionWaveSpawned`、显示校门光标、`spawnExtractionWave`、`spawnPursuitRiders(2)`、警报与撤离横幅。
- **UI**：`index.html` 新增 `#upgrade-screen`（`.overlay.modal.upgrade-overlay`）与 `#upgrade-cards`；`styles.css` 新增 `.upgrade-card` 三列网格、四种 `tone-*` 顶边色、悬浮位移/光晕与窄屏单列布局；卡片点击由 `_bindUI()` 中的事件委托转给 `_chooseUpgrade()`；`_bindGlobalKeys()` 的 `state === 'upgrade'` 分支处理 `Digit1/2/3` 并屏蔽其它热键。
- **数值挂钩**：`_fireRifle()` 的基础伤害乘 `1 + run.upgrades.damage`；`_startReload()` 的装填总时长除以 `1 + run.upgrades.reload`；`tick()` 的自然回血上限加 `regen * 15`、恢复速率乘 `1 + regen * 0.25`（再乘难度系数）。
- **回归**：`tests/smoke.mjs` 的 `activateNode()` 在节点完成并进入 `upgrade` 状态后用测试模式固定卡组选择 `cooling`/`missile`/`style`，因此既有节点、检查点与撤离断言保持；另用 CDP 探针验证真实指针锁下点击卡片会回到 `playing` 并重新锁定，选卡期间无暂停界面。

## V1.5.1 修复：镜头稳定与防穿模

- **精确建筑射线**：`map.js` 新增 `rayBuilding(origin, dir, part, maxT)`，AABB 粗筛后用 footprint 多边形逐边求交并校验高度区间；`raycastWorld` 对建筑改用该函数。修正旋转楼宇 AABB 偏大导致的相机误触发与抖动，同时改善视线/子弹遮挡精度。
- **相机避障平滑**：`game.js::_updateCamera` 以 `_camClamp` 记录遮挡收缩系数：命中建筑时立即 `min()` 收近（避免穿墙），无遮挡时 `damp(...,3.2,dt)` 缓慢恢复，开镜时复位为 1；修复贴墙/绕角时相机来回弹跳。
- **摩托胶囊碰撞**：`bike.js::_blockedAt(x,z)` 组合三圆（中心 0.46；前 0.78/0.36；后 0.68/0.36），替换原单圆检测，车头/车尾不再切入墙体与绿篱。
- **障碍扩充**：`tools/v3-import.mjs` 将 `G04 / S01 / S02 / R00 / site_patch` 纳入 0.45m 栅格障碍提取，障碍数 78→90；已校验出生点 `(-168,196)`、正门 `(-167.5,217)`、西操场节点 `(-415,-43)`、图书馆前 `(-182,58)`、学二食堂 `(281,-18)` 与测试位 `(-404,-114)/(-112,108)` 均不在障碍内。

## V1.5 V 键开镜与战术音效

- **开镜输入**：`tick()` 的 `wantAim` 改为 `state === 'playing' && input.isDown(settings.keys.aim || 'KeyV') && reloadTimer <= 0`；移除 `mouse.right` 条件。浏览器会把「按住右键拖动」识别为后退/关闭页面/返回桌面的鼠标手势，页面的 `contextmenu`/`mousedown` 拦截盖不住这一步，因此瞄准镜改由 V 键触发；`input.mouse.right` 仅保留给指针锁误释放恢复逻辑使用。HUD 提示、操作说明与 README 操作表同步改为 V。
- **测试**：`tests/smoke.mjs` 的开镜探针改为向 `input.keys` 加入 `settings.keys.aim`，并先单独按住 `mouse.right` 跑 36 个 tick 断言 `aiming === false`，再按 V 断言进入开镜；松开 V 后断言退出。
- **开镜音效**：`AudioEngine.scopeIn()` 用带通噪声 + 三角下滑音模拟镜筒机械声，`scopeOut()` 用反向气流声；`_setAiming()` 在 `aiming` 状态切换时调用。
- **屏息音效**：`breath(inhale)` 用 0.5s 带通噪声模拟吸气/呼气；tick 记录 `_wasHoldingBreath`，在按住开镜屏息键的上升沿/下降沿各触发一次。
- **低生命心跳**：`heartbeat(intensity)` 产生两次低频正弦脉冲 + 低通噪声；tick 在 `0 < health < 32` 时按 `intensity = clamp(1 - health/32, 0.35, 1)` 调用，间隔 `0.92 - 0.36 * intensity` 秒，`_heartbeatLast` 再设 0.26s 下限。
- **天气环境声**：`setWeather(weather)` 用 1.2s 循环噪声源 + 滤波器建立底噪：`rain` 为 2350Hz bandpass、增益 0.058，`fog` 为 330Hz lowpass、增益 0.05，`clear` 淡出到 0；`_init()` 创建循环源并应用当前 `weather`，`_ensureWeather()`/`_applyWeatherAudio()` 负责惰性创建与目标值插值。`Game._applyWeather()` 同步调用 `audio.setWeather()`。
- **雷声**：`thunder()` 用两段低频噪声滚雷 + 正弦下潜；tick 在雨天且处于 playing/tour 时按 9–19 秒随机间隔触发音效（`_thunderTimer`），非雨天重置计时。与既有 `shell()`、`radio()`、V1.3 重制的引擎/枪声共同构成新音效层。

## V1.4 战术协同 / 镜内枪械 / 天气与巡览

- **小队换位**（`hostiles.js`）：`_orderSquadFlank()` 在佣兵进入 `aim` 时挑选附近 28m 内 1 名 `walker/runner`（`elite` 为 2 名），设置 `flankTimer`（1.7s / 2.5s）、`tacticCooldown=5.5s` 和随机侧向符号；`_flankMove()` 按玩家方向计算切向 + 距离保持向量，`los` 且 70m 内使用侧移，否则回落到流场；`z.flankTimer > 0` 时跳过原地 `aim` 转换，移动时播放 `aim_run`。狙击手不走该逻辑。
- **狙击手转移**：`Game._updateAimMarker()` 记录准星对同一名 `sniper` 的连续命中次数（0.055s/次），达到约 0.55s 调用 `hostiles.alertSniperAim()`；`_beginSniperRedeploy()` 设置 `redeployTimer=1.55s`、`redeployCooldown=6s`、`state='chase'`、隐藏激光；`update()` 在可行动时以 4.2m/s 沿侧向移动并在 `_moveGround` 受阻时回退流场；狙击手受伤时同样触发。
- **镜内武器**（`game.js`）：`_buildWeaponView()` 克隆 `assets.gunTemplate`，以 0.3 倍缩放和 `(0.24,-0.12,-0.8)` 局部位置挂到场景，并作为枪身子物体添加筒/环/座；`_updateCamera()` 每帧复制相机姿态，叠加随 `recoilPitch`、车速和 `player.lean` 的位移/旋转；`_setAiming()` 和退出路径控制可见性，不恢复全屏黑框。
- **屏息**：`KEYMAP_DEFAULT.holdBreath='KeyC'`；`tick()` 在 `wantAim` 条件下按 `input.isDown()` 扣减 `breath`（0–1，3.2s 耗尽，4.8s 回满），`scopeSway` 乘 0.16；`#scope-breath` 条宽与 `active/low` 状态由 `_updateScopeBreath()` 更新。
- **弹孔与声音**：`_placeBulletDecal()` 使用 48 个共享 `CircleGeometry` 池，按 `raycastWorld` 的 `hit.type/hit.part.box` 估计墙面轴对齐法线，地面用 (0,1,0)，加 0.018m 偏移与 polygonOffset；`_fireRifle` 命中世界时写入；`audio.shell()` 每秒射击补充高频弹壳落地声。
- **天气**：`SETTINGS_DEFAULT.weather` 支持 `clear/rain/fog`；`_applyDaylight()` 保存 `_fogBase` 后调用 `_applyWeather()`，后者按天气缩放 `scene.fog.near/far`（薄雾 ×0.42/0.55，小雨 ×0.72/0.8）；`_buildRain()` 生成 650 段 `LineSegments`，`_updateWeather()` 每帧以 `player.pos` 为锚更新落线与回收到 24m 高；`hostiles.setWeather()` 设置命中率惩罚（小雨 0.06、薄雾 0.10）。
- **电台**：HUD 内 `#radio-panel` + `#radio-text`；`Game._radio()` 节流 0.35s、按持续时间自动隐藏、调用 `audio.radio()`（带通噪声 + 双音），并在未静音时用 `speechSynthesis` 以 `zh-CN`、rate 1.12、pitch 0.82 朗读；开局/节点触发/第三节点开启各一条。
- **难度**：`config.js` 的 `DIFFICULTIES`：新兵 `accuracyAdd +0.10 / damageMul 0.7 / spawnMul 0.8 / regenCap 70`，老兵 `0 / 1 / 1 / 50`，噩梦 `-0.08 / 1.35 / 1.3 / 35`；`HostileManager.setDifficulty()` 与 `_scaleCount()` 用于命中/伤害/增援数量，`Game` 的脱战回血读取 `difficultyDef`；设置页 `#set-difficulty` 下拉切换。
- **校园巡览**：`startTour()` 重置本局→`hostiles.ambientEnabled=false`→`hostiles.clear()`→`state='tour'`；`tick()` 的 `tour` 分支只更新 `player.update`、引擎声、相机、尘土/喷焰与特效，跳过武器/敌人/任务；`tour-screen` 显示操作说明，`H` 隐藏/恢复面板，`1/2/3` 切夜/昏/昼，`[/]` 微调日照，`Esc` 回主菜单；`_hideAllOverlays()` 包含 `tour-screen`。

## V1.1.2 右键稳定性与 V 键备用

- **全局右键拦截**：`Input` 在 `document` 捕获阶段无条件阻止 `contextmenu`（文本输入控件除外），同时阻止右键 `auxclick`；右键 `mousedown` 在输入启用且指针锁/测试模式下调用 `preventDefault`。
- **意外释放指针锁**：记录 `lastRightDownAt`；`Game._onLockLost()` 发现指针锁在右键后 350ms 内丢失时不会暂停，而是下一次宏任务重新 `requestLock()`；若再次返回 `pointerlockerror` 才进入暂停。
- **备用开镜键**：`KEYMAP_DEFAULT.aim = 'KeyV'`、`KEY_LABELS.aim = '瞄准镜'`；`tick()` 的 ADS 条件为 `mouse.right || isDown(keys.aim)`。设置页可重绑定，HUD 提示与操作说明标为「右键 / V 瞄准镜」。

## V1.3 重型操控 / 音效 / 任务导航

- **重型操控**：`RIDE`：`CRUISE 12.5`、`BOOST 20`、`ACCEL 3.6`（冲刺 ×1.85）、`DECEL 8.0`、`BIKE_COAST 1.3`、`BIKE_OVERSPEED_DECEL 1.8`、`BIKE_REVERSE 3.2`、`BIKE_TURN_RATE 0.85`、`LOOK_SENS 0.0012`、`CAMERA_DIST 4.7`；`bike.js` 转向惯性 damp 2.8、速度系数 `clamp(sp/10,0.14,1)/(1+sp*0.02)`；新增 `_moveDir` 行进方向惯性（抓地 `grip = 3.0 + clamp(7.5 - sp*0.42, 1.7, 7.5)`，低速 30）与 `slip` 侧滑角；撞墙后速度 ×0.2 并对齐方向；悬挂 82/10；`game.js` 相机跟随 6.5、入弯侧倾 0.26、加速俯仰 0.02；甩尾/手刹触发额外尘土与 `audio.skid()`。
- **音效重制**（`audio.js`）：`_init` 增加 `ConvolverNode`（`_makeImpulse(1.6,2.8)` 程序脉冲）+ `sfxSend`/`musicSend`；`startEngine` 改为 7 路（saw/square/saw/triangle + 排气带通噪声 + 高速风噪 + 增压三角啸叫），`setEngine` 按 4 档 RPM 曲线驱动音高/滤波/音量；重写 `shoot→enemyShoot→playerHit→missile→explosion→reload→hit→kill→pickup→overdrive`；新增 `impact/skid/reinforce`，`game.js` 碰撞与节点增援接入；移除 `growl` 调用。
- **任务导航**：`index.html` 的 `.hud-objective` 增加 `#objective-guide`（`#og-arrow` 旋转箭头、`#og-title`、`#og-sub`、`#og-dist`）与 `#objective-steps` 两步条；`Game._nextTarget()` 取最近未启动节点 / 全部启动后取正门，写入 HUD snapshot 的 `guide`；`hud.js` 每帧更新箭头角度（`-wrap(targetYaw - p.yaw)`）、名称/距离/步骤高亮；`_updateMarkers` 给当前目标加 `.target`（★ 标签 + 金色脉动），`_drawMinimap` 画玩家→目标虚线、目标脉动圆环；`startRun`/`_activateNode`/撤离横幅写明下一步与下一目标距离。

## V1.2 厚重操控与防穿模

- **小地图右上角**：`.minimap-panel` 改为 `right:24px; top:78px`（原右下角），击杀播报 `.kill-feed` 顺延到 `top:312px`；小屏断点同步调整（≤760px top 72px / ≤640px top 62px）。
- **厚重操控**：`RIDE` 调整：`LOOK_SENS 0.0022→0.00145`、`BIKE_TURN_RATE 1.85→1.15`、`ACCEL 6.2→4.8`、`DECEL 15→9.5`、`BIKE_COAST 3.0→1.9`、`BIKE_OVERSPEED_DECEL 4.0→2.6`、`CAMERA_DIST 4.4→4.6`；`bike.js` 新增 `steerState` 一阶转向惯性（damp 4.2，按速度系数 `clamp(|v|/9,0.16,1)/(1+|v|*0.012)` 缩放），冲刺加速度 ×1.55；悬挂弹簧 120/14→95/11.5，侧倾 damp 8→5.5、幅度 ×0.018→×0.022；`game.js` 相机跟随延迟 15→8.5（开镜 20）、入弯侧倾 0.16→0.22、增加 `accelVis×0.014` 俯仰与冲刺后拉 0.35m。
- **道具障碍防穿模**：`tools/v3-import.mjs` 对 `G01/G02/G03` 与 `bench/lamp` 资产中与 0.34–2.1m 高度带相交的三角形做 0.45m 栅格标记并合并为 AABB（78 个 `obstacles`），随 `campus-data.js` 输出；`map.js` 的 `collidesGroundObstacle` 增加 `hitsObstacle()`（圆 vs AABB），`isGroundWalkable` 以 0.45m 余量避开障碍，摩托/佣兵均不再穿过大门灌木丛、门柱墙体、护栏、长椅与路灯。

## V1.1 瞄准镜与枪战手感

- **右键瞄准镜**：按住鼠标右键（`input.mouse.right`）且不在换弹/顿帧中进入 ADS。`tick()` 开头同步 `_setAiming()`，将 `this.aiming` / `player.ads` 写入骑手，隐藏 `player.root`，显示 `#scope-overlay`，给 `#hud` 添加 `.scoped` 类；松开右键、暂停、开地图、失败、换弹时自动退出并恢复模型。
- **第一人称镜内相机**：`_updateCamera` 在 ADS 时把目标相机位置从肩后 4.4m 移到骑手视线高度（前向 0.24m、右偏 0.07m、离地约 1.65m），取消第三人称镜头碰撞；FOV 从基准 72° 平滑收窄到 `SCOPE_FOV 26`，位置跟随速度 15→22、FOV 阻尼 5.5→14。
- **镜内晃动与操控**：ADS 时鼠标灵敏度 ×`ADS_SENS 0.55`；随机镜内晃动幅度 `0.0008 + speedRatio×0.0022`（约 0.0008–0.003 rad），叠加在相机 yaw/pitch 上。开火时镜头上跳/水平散布 ×`ADS_RECOIL_MULT 0.62`，准星扩散增量 ×`ADS_BLOOM_MULT 0.55`；腰射仍使用枪口节点，ADS 枪口焰与曳光从镜头前 `forward×0.62m` 出膛。
- **镜内 UI**：`#scope-overlay` 保持透明底，只绘制 66vmin 细亮镜圈（浅青描边 + 轻微外发光），内层 `.scope-reticle` 含浅青十字分划、中心红点、密位刻线；V1.1.1 移除了全屏黑色径向遮罩、粗黑镜圈与黑色内阴影，四周场景保持可见。仅隐藏准星十字、氮气环与氮气标签，命中标记、受伤方向弧、生命/弹药和 minimap 保留。
- **控制迁移**：鼠标右键不再触发车载火箭；`KEYMAP_DEFAULT` 新增 `missile: 'KeyX'`、`KEY_LABELS` 新增「车载火箭」，`_updateWeapons` 改为 `input.consume(keys.missile || 'KeyX')`。HUD 底部提示与操作说明同步改为「右键 瞄准镜 · X 火箭」。
- **验证**：自动化探针确认右键后 `aiming=true`、`#scope-overlay` 可见、`HUD.scoped`、`player.root.visible=false`、FOV=26、相机 y=1.65、距骑手约 0.25m；松开后 FOV 回到 72、模型可见；`X` 键成功发射 3 枚火箭。完整回归测试见 `tests/smoke.mjs`。

## V1.0 硬核弹药与难度

- **取消自瞄**：删除 `AIM_ASSIST_DEG / AIM_NO_ASSIST_DEG / settings.aimAssist` 与设置面板「瞄准吸附」开关；`_findAimTarget()` / `_isHeadshot()` 替换为 `_raycastHostile(origin, dir, maxDist)`：沿准星射线对每名存活佣兵求交——头部球体（中心 `HEADSHOT_HEIGHT 1.64×scale`、半径 `HEADSHOT_RADIUS 0.25×scale`）与躯干竖直圆柱（半径 `BODY_RADIUS 0.34×scale`、高 `BODY_TOP 1.46×scale`），取最近命中；`_fireRifle` 同时做 `raycastWorld`，建筑/地面更近则命中世界。准星标记 `_updateAimMarker` 复用同一精确射线（头部红 / 躯干橙 / 地形青）。
- **有限弹药**：`RIFLE` 新增 `AMMO_START_RESERVE 60`、`AMMO_MAX_RESERVE 120`、`AMMO_PICKUP_RADIUS 2.9`、`AMMO_DROP_LIFETIME 45`、`AMMO_DROP_MAX 16`。开局 30 发弹匣 + 60 备弹；换弹完成时 `take = min(MAG_SIZE - mag, reserve)` 从备弹扣除；备弹 0 时手动/自动换弹都不启动，扣扳机按 1.8s 节流提示「弹药耗尽 · 击倒红方佣兵拾取弹药包 · 车载火箭仍可用」；HUD 弹匣读数改为 `30 / 60`（`#hud-ammo` / `#hud-reserve`），合计 ≤ 一匣 `.low` 变红闪烁，0/0 `.empty` 显示「弹药耗尽」。
- **弹药包掉落**：`_handleKill` 调用 `_spawnAmmoDrop(h)`，按 `HOSTILE_KINDS[kind].ammoDrop` 掉落（步枪手 12 / 突击手 10 / 重装兵 30）；弹药箱 = 箱体 + 深色盖 + 金色绑带 + 提手 + 贴地金色光圈 + 2.6m 光柱 + 光斑，绕 Y 旋转上下浮动；`_updateDrops(dt)` 在骑手距包 ≤ 2.9m 且备弹未满时自动拾取：`reserve += min(amount, 120 - reserve)`，`audio.pickup()` + 横幅「弹药补给 +N」+ 光圈粒子；45 秒后淡出消失，场上超过 16 个时移除最旧；小地图以金色小方块标出。重开/检查点重试时 `_clearDrops()`。
- **难度上调**：`HOSTILE_KINDS`：步枪手 瞄准 0.45s / 冷却 1.15s / 伤害 5 / 命中 0.62；突击手 0.30s / 0.8s / 4 / 0.52；重装兵 0.68s / 1.6s / 7 / 0.68。`_fireAtPlayer` 命中率改为 `accuracy - dist×0.0035 - speed×0.010`，夹在 6%–72%（原 0.005/0.016、5%–55%）；点射后间隔下限 0.7→0.45s；`PLAYER_HEALTH` 脱战回血 5s→7s、5/s→3/s、节点回血 25→20；`AMBIENT_RESPAWN_INTERVAL` 2.8→2.2s。
- **自然回血上限 50**：`PLAYER_HEALTH.REGEN_CAP = 50`；`Game.tick` 只在生命 < 50 时自然恢复，最高补到 50；节点 +20、检查点回满可以突破上限。HUD 生命条在 50% 处有短刻线。
- **狙击手**：新增 `HOSTILE_KINDS.sniper`（55 HP、射程 110m、瞄准 1.8s、冷却 3.0s、单发 20 伤害、命中 0.82、分数 300、弹药掉落 20）。每次节点触发 `spawnReinforcements` 额外调用 `spawnNodeSniper`，优先选择距玩家 42–115m 且有视线（`hasLineOfSight`）的可行走格；瞄准最后 72% 时间显示 `LineBasicMaterial` 红色激光（`_updateSniperLaser`），受击/硬直/死亡立即隐藏，移除时释放几何与材质。
- **追击骑手**：新增 `HOSTILE_KINDS.rider`（95 HP、15.2m/s、射程 42m、3 连发每发 6 伤害、命中 0.5、分数 300、弹药掉落 20）。模型为红方士兵 + 程序化红黑摩托；`_makeRiderModel` 将士兵抬高 0.3m、使用 `aim_crouch_idle` 静帧坐姿。第三节点启动后 `spawnPursuitRiders` 从玩家侧后方/后方 48–100m 选取两处生成。`_riderMove` 负责持续移动：无视线或远距离用流场，46m 内进入 18–34m 侧向绕行，距离过近则后撤；在 `aim` / `shoot` 状态下仍调用 `_riderMove(..., true)` 保持移动，边骑边打。单帧步长上限 18m/s。
- **提前量瞄准**：`_fireAtPlayer` 按 `lead = clamp(dist/160, 0.025, 0.3) × (狙击手 0.8 / 其他 0.5)` 把瞄准点沿玩家速度向量前移；命中率沿用削弱后的距离/车速惩罚。`MAX_HOSTILES` 24→32。

## V0.9 V3 写实校园地图

- **数据来源**：`STDU_Modular_V3.blend` 配套的 V3 分件导出包（`V3_work/map/manifest.json`、114 栋建筑 + 39 条道路 + 255 棵树 + 正门/场地/家具、`Facades.png` 6144×2315、`Campus_202208.png` 4750×2700、`Site.png` 3800×2160）。
- **离线导入** `tools/v3-import.mjs`：
  - 遍历 203 个静态 glTF 分件（跳过树与棚拍地面 `SITE03`），按节点世界矩阵烘焙顶点/法线/UV，按「材质名 + 是否投影」合并为 41 个材质批次：290,670 顶点 / 190,987 三角形 / 11.6MB（`assets/v3/static.json|.bin`）。
  - 材质颜色补齐：glTF 未导出的节点调色材质（沥青、花岗石、人造草等 16 种）取自 Blender 材质审计的线性 RGB；贴图材质保留 `Facades.png` / `Campus_202208.png` / `Site.png` 与 0.28 自发光系数。
  - 树木：255 棵共用 4 套模板（源 17.6–17.7k 三角形/套）；离线顶点聚类（0.55m 网格）简化到 1,954–2,018 三角形/套，合并顶点色后输出 4 个 `InstancedMesh`（约 50 万三角形）。
  - 碰撞/小地图：由 `layouts.json` 各层外轮廓去重生成 145 个建筑轮廓（114 栋建筑），`routes.json` 39 条道路折线，树根位置 255 处，写入 `src/campus-data.js`（保持旧 `CAMPUS_DATA` 结构，`map.js`/`hud.js`/`game.js` 无需改接口）。
- **运行时** `src/campus-v3.js`（替代旧 `campus-scene.js`）：
  - 加载 `static.json|.bin` 与三张贴图（sRGB、8×各向异性）；按材质创建 `MeshStandardMaterial`（DoubleSide，贴图材质带 emissiveMap）。
  - 光照：半球 0.38 / 环境 0.13 / 太阳 1.30 / 补光 0.18（白天），三段昼夜插值（0 夜 / 0.5 黄昏 / 1 白天）与 2048² 静态烘焙阴影（太阳正交 ±660m，首帧与昼夜变化防抖重烘）；天空画布云层、天际雾、ACES 曝光 0.96。
  - 贴图自发光随日照放大（夜晚窗格微亮）；原主菜单/全图相机、HUD 与动态对象不变。
- **坐标重定位**（V3 校园网格）：出生点 `(-168,196)` 正门内侧一教前院，朝西偏北；撤离点正门 `(-167.5,217)`；节点 西操场 `(-415,-43)`、图书馆前 `(-182,58)`、学二食堂西侧 `(281,-18)`；校园边界按 V3 地表内缩为 `x[-484,454] z[-274,254]`。
- **性能**：开局 11 名佣兵约 88 万三角形 / 415–450 draw calls（V3 静态 19.1 万 + 树木约 50 万 + 角色枪械约 20 万）。旧 `campus-scene.js` / `campus-optimize.js` 移入 `legacy/`，`assets/ground.jpg` 不再加载。

## 一句话

**现代战术士兵骑着武装摩托穿过整座写实校园，用一把清晰可见的 M4A1 和车载火箭清理红方佣兵，在三处应急电源停车启动，最后回校门撤离。**

- 场地：STDU_Modular_V3 写实校园（约 950×540m 地表）；114 栋建筑、39 段道路、正门、西操场与球场、255 棵树、三张图集贴图。
- 玩家：现代战术士兵（不是机甲）+ 武装摩托；M4A1 步枪在第三人称镜头中可见。
- 敌人：红方佣兵（步枪手 / 突击手 / 重装兵），不是丧尸。
- 目标：三处节点顺序任意，全部启动后校门撤离；停车才能交互。

## V0.8 全图

### 目标

小地图只提供局部态势；玩家需要随时查看整座校园、三处节点、校门与红方分布，并且希望“俯视”是真实的 3D 校园，而不是又一张平面图。

### 方案

- **入口**：HUD 小地图标题栏「全图 M ⤢」、点击小地图面板、`M` / `Tab` 快捷键、暂停菜单「校园全图」按钮。
- **相机**：复用主相机，在 `Game.openMap()` 中切成高空透视俯视相机（FOV 42°，默认俯角约 59°、距离按视口宽高比自适应），并暂停骑行/敌人/计时模拟。离开时通过 `_updateCamera(0, true)` 恢复骑行相机。
- **相机控制**：左键拖动绕校园中心旋转并改变俯仰，滚轮缩放（280–1900m）；`+` / `−` / 重置按钮与 `+` / `-` / `R` 键可调。相机始终看向校园包围盒中心。
- **显示**：继续由主渲染器绘制真实三维校园；打开时临时把场景雾推到 2400–6500m，关闭时恢复原 near/far，避免 1000m 俯视被雾洗白。
- **叠加层**：独立 2D `<canvas>` 用投影坐标绘制：玩家黄色方向箭头与「铁骑-00」、节点菱形（未启动/已启动）、正门菱形（未解锁/可撤离）、存活佣兵红点；DOM 覆盖标题、图例、操作提示与按钮。
- **状态与指针锁**：状态改为 `map` 后先释放指针锁，`_onLockLost` 只在 `playing` 状态暂停，因此不会被误判为暂停；关闭时若来自骑行则重新请求指针锁并重启音乐/引擎音，若来自暂停则回到暂停界面。
- **点击说明**：浏览器指针锁会把鼠标事件交给画布，因此锁定骑行时用 `M` / `Tab`；鼠标未锁定时可直接点击小地图，暂停菜单中始终可以点击「校园全图」。

### 验收要点

- 点击小地图 → `state === 'map'`、`#tacmap` 可见、相机高度 >500m、FOV 42、标记画布有内容；点击关闭按钮 → `state === 'playing'`、相机高度恢复到约 2m。
- 验证全图打开/关闭后，场景雾 near/far 恢复为原值；玩家位置、节点、生命与弹药不变。
- 测试真实鼠标锁定与暂停菜单两条路径均正常；控制台零错误。
- 截图：`map.png`（默认白天俯视全图）。

## V0.7 处理的内容

| 项 | 处理 |
|---|---|
| 命中缺少分区 | `_isHeadshot()` 对头部球体（中心 `HEADSHOT_HEIGHT 1.64m`、半径 `HEADSHOT_RADIUS 0.25m`，乘体型缩放）做射线检测；爆头伤害 ×2（26 → 52）、击杀得分 ×1.5、`run.headshots` 计入结算；满血步枪手需 2 发爆头 |
| 爆头反馈 | 准星标记瞄头时变红（`0xff4a30`）缩小；命中红色 hitmarker + `audio.headshot()` 金属声 + 镜头轻震；飘字「52 / 爆头」「爆头击倒」；击杀播报 `kf-hs` 标签；命中特效偏橙红；爆头顿帧 0.036s（上限 0.075） |
| 缺少“差一点被打中”的紧张感 | `_fireAtPlayer` 计算落点与玩家最近距离：≤ `NEAR_MISS_DIST 2.6m` 触发擦弹（`audio.crack()` 破空音 + 淡色方向弧）；≤ `NEAR_MISS_DODGE_DIST 1.5m` 触发 `_handleDodge`：+150 分（过载 ×2）、风格 +0.12、金色横幅「JUST DODGE · 擦身而过 +150」，`lastDodgeAt` 0.85s 冷却 |
| 不知道子弹从哪来 | `_handlePlayerHit` 记录来源世界方向，`hud.hurtDirection()` 在准星外生成方向弧（最多 6 条），每帧按玩家朝向换算屏幕角度实时旋转；受击弧 1.05s、擦弹弧 0.62s；脚本伤害无来源时不产生方向弧 |
| 敌人中弹没有“挨打”的实感 | 非致命命中叠加 `flinch`（躯干 0.8 / 头部 1.15，上限 1.4），`hostiles.update` 以 5.5/s 衰减并驱动 `gfx.visual.rotation.x = flinch × 0.26`（后仰）；同时沿朝向后退 0.12m（头部 0.24m，重装兵 ×0.45）；致命命中清零不再抖动 |
| 铁骑外观粗糙 | `bike.js::_buildModel()` 重写：倒置金色前叉/上下三角台、分体车把/握把/后视镜、楔形前整流罩 + 风挡 + 深色灯碗双 LED 大灯（透镜高光 + 随昼夜变化的光晕）、8 段弧形前挡泥板、五辐轮圈 + 圆环胎 + 深钢刹车盘、车架梁/后摇臂、气缸散热片 + 金色边盖 + 散热器 + 下护板、金/青拉花侧整流罩、雕塑油箱 + 油箱盖、上翘尾罩 + LED 尾灯条 + 牌照架、上翘双排气 + 热焰光晕、链条/后链轮/后减震/脚踏；修正车轮转向（`w.rotation.x = -wheelSpin`） |
| 画面发灰发白、像塑料 | `index.html` 在创建场景前开启 `THREE.ColorManagement.legacyMode = false`：此前 r147 把十六进制材质色当线性值再经 sRGB 输出，树冠发薄荷绿、红方佣兵发粉、铁骑发橙；开启后树/车/佣兵/建筑纯色都回到设计色 |
| 建筑/树像浮在贴图上 | 启用 2048² 静态烘焙日照阴影（`PCFSoft + autoUpdate=false`，首帧与昼夜滑杆防抖后各烘一次）、补上未加入场景的 `groundShadowMesh`（`ShadowMaterial` 0.52）与合并网格的 `castShadow/receiveShadow`；提高太阳/环境光比（白天太阳 1.48，半球 0.48、环境 0.18、补光 0.24）；`applyDaylight` 手动刷新被冻结的灯光矩阵 |
| 树全是低模薄荷色球 | 移除 `campus-optimize.js` 的二次树冠降面；`makeCanopyGeometry` 改为 1 级细分二十面体 + 确定性噪声的平面着色叶团，深绿三色分层；树干 6 面 |
| 天空/远景割裂 | `scene.fog` 按昼/昏/夜三段插值并贴合天际线；`makeBackground` 加入确定性云层与更柔的暗角；地面卫星贴图降低提亮、卫星纹理加 0.68 透明度的高频细节层（64×40 平铺） |
| HUD 小字白天看不清 | 提升读数/节点/小地图/按键提示字号，`.hud.daylight` 提亮 `--faint/--muted` 并加深左侧/左下底板；微调摩托排气、尾灯、引擎光斑尺寸与透明度 |

## V0.6 处理的内容

| 项 | 处理 |
|---|---|
| 昼夜只有开关 | `settings.daylight` 0..1 滑杆；`campus-scene.applyDaylight(t)` 以夜晚 / 黄昏 / 白天三段插值天空贴图、太阳颜色/强度/高度、半球光、补光、环境光、曝光、窗灯 emissive、屋顶与地面色；星月按 `(1-t)^1.6` 淡出；骑手补光、车灯、接触阴影浓度同步 |
| 命中没有确认感 | HUD `damageNumber()`：命中白色伤害数字、击倒金色得分 + 连杀倍率，0.7–0.95s 上飘淡出；佣兵材质按个体克隆，受击 0.09s emissive 闪红 + 4.5% 缩放脉冲；hitmarker 每次命中重播，击倒金色放大；命中音随机音高 |
| 人物“飘”在地上 | `contact-shadow.js` 贴地径向暗斑：摩托 1.5×2.9m、佣兵 1.25m，浓度白天 0.62 / 夜晚 0.28，`renderOrder=1`、`depthWrite=false` |
| 配置残留 | 删除飞行/丧尸时代字段：`CEILING / BITE_* / JUMP_* / MAX_ZOMBIES / HORDE_TRIGGER / GATE_MAX_ALT / NODE_HOVER_* / WALKER_HP 等`；`STYLE_LOW_FLIGHT → STYLE_HIGH_SPEED`，`STYLE_AIR_KILL` 删除（`MIN_ALT / ROOF_CLEARANCE` 仍被 map.js 使用，保留） |
| 命名残留 | `game.zombies → game.hostiles`，`damageZombie → damage`，`stunZombie → stun`，`spawnHorde → spawnReinforcements`，`spawnStarterHorde → spawnStarterPatrol`，`_firePalm → _fireRifle`，删除 `_handleBite / _heightDamageMul / _makeZombie / getAliveZombies` |
| 数值分散 | `HOSTILE_KINDS`（佣兵类型表）、`REINFORCEMENTS`（开局/节点/撤离编成）、`PLAYER_HEALTH`（100 生命 / 5s 脱战 / 5 点每秒 / 节点 +25）集中到 `config.js` |
| README 与代码不一致 | 启动节点 +25 生命原本只在结算时执行，现移到 `_activateNode` |

## 本轮解决的问题

| 反馈 | 处理结果 |
|---|---|
| 人物太丑/不够帅气 | 换成 BAMEN 现代战术士兵骨骼模型（20+ 动作片段），深蓝/黑/暗红配色 + 青色面罩光学；第三人称镜头降低到肩后 4.4m、离地约 2m |
| 不使用机甲作为玩家 | 移除悬浮战甲与机甲模型；玩家是穿戴战术装备的人类士兵 |
| 看不到枪 | 手持 M4A1 完整模型；步枪挂在骑手前侧并带枪口节点，车体不再以隐藏双联机枪作为主武器 |
| 丧尸不行 | 删除丧尸 AI/音效/UI 文案；换成红方佣兵，从流场推进 → 停下瞄准 → 点射 → 被击杀死亡动画的完整枪战循环 |

## 操作与骑行

| 输入 | 动作 |
|---|---|
| `W` | 油门 |
| `S` | 刹车；停稳后继续按住倒车 |
| `A` / `D` | 左右转 |
| 鼠标移动 | 视角/瞄准，同时带动车头 |
| `Shift` | 冲刺：22m/s，耗推进能量 |
| `Space` | 手刹 |
| 鼠标左键 | M4A1 步枪（30 发弹匣，后坐上跳 + 准星扩散） |
| `R` | 换弹（1.65s，打空自动换弹） |
| 鼠标右键 | 车载火箭 |
| `Q` | 氮气过载（6 秒） |
| `E`（按住） | 停车交互：节点/校门 |
| `Esc` | 暂停 |

| 项 | 值 |
|---|---|
| 巡航 / 冲刺 | 12.5 / 20.0 m/s（约 45 / 72km/h） |
| 加速 / 刹车 / 滑行 | 3.6 / 8.0 / 1.3 m/s² |
| 推进消耗 / 恢复 | 0.22/s / 0.20/s |
| 交互条件 | 节点 9.5m 内、`|speed| ≤ 1.2m/s`，按住 2 秒；校门同理，按住 1.5 秒 |
| 碰撞 | 建筑、校界、树干；碰撞后速度 ×0.25 并震屏 |
| 相机 | 距离 4.7m、肩偏 0.7m、高 0.85m（离地约 2.0m）；FOV 72° + 冲刺/过载加成 |

## 玩家与生命

- 模型：`assets/models/soldier.glb`（BAMEN）；待机/骑行 `aim_crouch_idle` / `aim_crouch_walk` 循环，射击/换弹/受击在躯干与头部叠加 `shoot / reload / hit` 片段；深蓝黑 + 暗红织物 + 青色面罩。
- 骑行反馈：前叉随转向摆动、悬挂弹簧、加速抬头/刹车点头、车身高频震动、引擎音高随车速油门变化、高速扬尘、刹车尾灯增亮。
- 武器：`assets/models/m4a1.glb`；挂在右手骨骼上跟随手臂动作，枪口位置取模型 `MuzzleDeviceTip`；后坐力带动枪身后移上抬与镜头上跳。动作片段与武器模型来源见 README 署名。
- 生命：100 点；7 秒未受伤后以 3 点/秒恢复；每次节点启动 +20；失败后重试回满。
- 受击：HUD 红闪、红边、震屏、`playerHit` 音效；生命归零 → 0.88 秒慢动作 → 失败界面。
- 检查点：保留已启动节点与升级，重置分数/击杀/计时并回满生命与弹药（30 + 60 备弹），清除场上弹药包。

## 红方佣兵

| 类型 | 生命 | 速度 | 距离 | 瞄准 | 点射 | 伤害 | 分数 |
|---|---|---|---|---|---|---|---|
| 步枪手 | 68 | 2.7m/s | 30m | 0.45s | 3 发 / 0.2s | 5 | 100 |
| 突击手 | 46 | 4.2m/s | 20m | 0.30s | 4 发 / 0.13s | 4 | 150 |
| 重装兵 | 180 | 2.0m/s | 38m | 0.68s | 5 发 / 0.2s | 7 | 400 |

- 状态：idle → chase（5m 网格流场）→ aim（停下、面向玩家、HUD 火力锁定）→ shoot（短点射）→ aim(冷却)；受击/火箭硬直为 stagger；HP 归零进入 dead 并播放 `death` 动作，1.7 秒后移除。
- 命中率：`accuracy - 距离×0.0035 - 玩家速度×0.010`，范围 6%–72%；移动越快越难被命中，但不再能靠慢速/远距离完全无伤。
- 每次射击都有枪口焰、曳光与 `enemyShoot` 音效；未命中点会偏离玩家数米；偏得越近反馈越强（≤2.6m 擦弹、≤1.5m 擦身而过）。
- 受击：非致命命中后仰（`flinch` 驱动 `visual.rotation.x`）并沿朝向后退一小步，重装兵减半；致命命中直接倒地。
- 开局：3 名步枪手在 28–46m 外，带 2.2–3.4 秒首发冷却；8 名巡游佣兵按最远点采样分散到校园各处（出生点 55m 外）；巡游上限 12，总上限 32。实测 11 人最小间距约 25m，X/Z 均有大幅跨度。
- 增援：节点 1 处 3 步枪手；节点 2 处 4 步枪手 + 1 突击手；节点 3 处 5 步枪手 + 2 突击手 + 1 重装兵；撤离阶段 4 步枪手 + 2 突击手 + 1 重装兵。
- 增援/撤离波也改为在环形候选点里用最远点采样，避免所有人刷在同一个角落。
- AI 是轻量实现：无完整探头/掩体/换弹，主要靠距离、视线、前摇和命中率构成压力。

## 武器与成长

- **M4A1**：hitscan，26 伤害（爆头 ×2 = 52），0.14s 间隔，30 发弹匣 + 60 备弹（上限 120），换弹 1.65s（`R` 或打空自动，过载加速，从备弹补满），单发 +0.055 热量，过热锁 1.25s，**无自瞄**（纯准星射线求交：头部球 1.64m/0.25m + 躯干圆柱 0.34m/1.46m，乘体型缩放）；每发镜头上跳 0.013 rad + 随机水平偏移 0.005 rad、准星扩散 +0.15，停火后以 5.2/s 回正。
- **弹药经济**：佣兵死亡掉落弹药包（12/10/30），骑过 2.9m 自动拾取；备弹满 120 时不拾取；备弹 0 且弹匣空时显示「弹药耗尽」，只能靠车载火箭或拾取恢复。
- **车载火箭**：3 枚/轮（升级 +2），每枚 88 伤害，半径 5m，冷却 4.8s，附带硬直。
- **过载**：风格/氮气槽满后按 Q：6 秒内不过热、射速 ×1.4、伤害 ×1.25、移速 ×1.2、换弹加速、火箭冷却清空/恢复 ×2、得分 ×2。
- **节点模块**：三处节点各一次三选一，从 6 种中随机抽本局尚未获得的 3 种（V1.6 起不再是固定顺序）；每张卡都是被动数值乘数。
- **计分**：步枪手 100 / 突击手 150 / 重装兵 400；爆头击杀 ×1.5；连杀倍率 +10%/层（最高约 2×）；擦身而过 +150（0.85s 冷却）；节点 +500；过载 ×2；评级 S≥6800 / A≥4400 / B≥2600 / C；本地最高分持久化。

## 场景与性能

- 写实校园场景为 STDU_Modular_V3 分件（114 栋建筑 / 39 段道路 / 正门 / 场地 / 255 棵树，见 V0.9 节）；默认白天，可连续切换黄昏/夜晚。
- 昼夜双主题：`applyTheme('day' | 'night')` 已接入设置；默认白天，设置里的「白天模式」开关立即切换并持久化。白天使用更亮的蓝天背景、日光、关闭窗灯 emissive、隐藏星月；夜间恢复冷色窗灯和星空。
- 静态场景按材质合并、树冠减面、矩阵冻结；与骑手/佣兵分离。
- 加载：`soldier.glb`（3.1MB）+ `m4a1.glb`（0.8MB），GLTFLoader + SkeletonUtils，启动时载入并准备玩家/敌方模板。
- 实测开局 11 名佣兵时约 **415–450 draw calls / 88 万三角形**（V3 静态合并网格 19.1 万 + 255 棵简化树约 50 万 + 角色/枪械/骑手约 20 万）；阴影为 2048² 静态烘焙（`autoUpdate=false`，昼夜变化时防抖重烘），运行时无逐帧阴影开销；无后处理。
- 性能资源占用明显高于旧丧尸（蒙皮骨骼与多种材质）；真实 GPU 帧率未在本环境验证。

## 保留 / 移除 / 暂不做

| 内容 | 状态 |
|---|---|
| 写实校园、摩托物理、建筑/校界/树干碰撞 | 保留 |
| 昼夜切换（默认白天） | 新增 |
| 降低镜头（肩后 4.4m / 离地 2m） | 调整 |
| 开场 11 名松散分布佣兵 | 新增 |
| 三节点、校门撤离、停车交互、检查点 | 保留 |
| M4A1、车载火箭、氮气、过热、评分、升级 | 保留 |
| 骑手人形模型 + M4A1 可见武器 | 新增 |
| 红方佣兵（三种）与瞄准/射击 AI | 新增 |
| 100 生命、回血、受击反馈、HUD 生命条 | 新增 |
| 悬浮战甲、丧尸、跳咬、旧音效文案 | 移除/存档到 `legacy/` |
| Boss、干员、联机、手柄、触屏、室内 | 暂不做 |

## 验收记录

- `npm test`：几何单测通过。
- `npm run test:smoke`：骑行、M4A1 击杀步枪手、过载、节点停车交互、被火力击倒、检查点、三节点撤离、结算、控制台零错误均通过。
- V0.7 探针：胸/头伤害 26/52、爆头 hitmarker/飘字/播报标签/结算计数、擦身而过 +150 与横幅、受击方向弧旋转与无来源保护、后仰冲量衰减均通过；`test:smoke` 与 `test:visuals` 保持通过。
- 真实 pointer-lock：点击启动 → 锁定鼠标 → W 油门、鼠标转向、左键开火、Esc 暂停 → 继续恢复锁定，已通过。
- 截图：`docs/screenshots/` 下 11 张 1440×900 实机截图（start / gameplay / dusk / night / fire-lock / node / fail / pause / result / settings / howto）。
- 限制：无硬件 GPU，SwiftShader 软件渲染 2–5fps 不代表真实浏览器；实际帧率需在用户 GPU 上确认。
