// 铁大铁骑 — 核心数值与场景配置
// 坐标来自 campus-data.js：x 向东、z 向南，单位米。

// 骑行物理
const RIDE = {
  PLAYER_RADIUS: 0.6,
  SPAWN_Y: 1.15,
  RIDE_HEIGHT: 1.15,
  MIN_ALT: 2.0,            // map.js 地面高度查询的下限
  ROOF_CLEARANCE: 1.15,    // map.js 屋顶碰撞余量

  CRUISE: 12.5,            // 约 45 km/h（重型街车，略降极速）
  BOOST: 20.0,             // 约 72 km/h
  ACCEL: 3.6,              // 起步更沉（V1.3 厚重感）
  DECEL: 8.0,              // 制动更线性，不再瞬间点头
  BOOST_DRAIN: 0.22,
  BOOST_REGEN: 0.075,      // 氮气回充：从 5s 一箱放慢到约 13s，冲刺要留余量
  BOOST_ENERGY_MAX: 1.0,
  BIKE_REVERSE: 3.2,
  BIKE_COAST: 1.3,         // 松油门后保留更多惯性
  BIKE_OVERSPEED_DECEL: 1.8,
  BIKE_TURN_RATE: 0.85,    // 车把转向更稳重（原 1.85 太灵活）
  BIKE_INTERACT_SPEED: 1.2,
  RAM_MIN_SPEED: 5.5,       // 摩托撞杀：约 20km/h 以上才触发，低于此速度不触发
  RAM_REACH: 1.15,          // 车头到骑手中心的撞击距离基准（再叠加目标体型）
  RAM_LAUNCH_MIN: 1.15,     // 撞飞最短距离
  RAM_LAUNCH_MAX: 2.2,      // 撞飞最长距离
  // V1.40 下车步战
  FOOT_SPEED: 4.1,          // 步行速度（m/s）
  FOOT_SPRINT: 5.8,         // 徒步冲刺（按住 Shift）
  FOOT_RADIUS: 0.36,        // 徒步碰撞半径
  FOOT_REMOUNT_RADIUS: 3.2, // 回到摩托旁多远可上车
  FOOT_DISMOUNT_MAX_SPEED: 3.2, // 车速高于此值时先减速再下车
  KNIFE_DAMAGE: 100,
  KNIFE_RANGE: 2.4,
  KNIFE_ARC_DEG: 58,
  KNIFE_COOLDOWN: 0.42,

  CAMERA_DIST: 4.7,
  CAMERA_SHOULDER: 0.7,
  CAMERA_HEIGHT: 0.85,
  BASE_FOV: 72,
  BOOST_FOV: 82,
  PITCH_MIN: -0.92,
  PITCH_MAX: 0.42,
  LOOK_SENS: 0.0012,       // 鼠标视角灵敏度下调（原 0.0022 太灵敏）
};

// M4A1 步枪（hitscan）
const RIFLE = {
  FIRE_INTERVAL: 0.14,
  FIRE_DAMAGE: 26,
  HEAT_PER_SHOT: 0.055,
  HEAT_COOL_RATE: 0.34,
  HEAT_COOL_DELAY: 0.35,
  OVERHEAT_LOCK: 1.25,
  SHOT_RANGE: 160,
  // 无自瞄：子弹只沿准星射线精确判定（躯干圆柱 + 头部球体）
  BODY_RADIUS: 0.34,       // 躯干命中圆柱半径（× 佣兵体型 scale）
  BODY_TOP: 1.46,          // 躯干命中圆柱顶部高度（× 佣兵体型 scale）

  // 战术射击手感（换弹 / 后坐力 / 准星扩散）
  MAG_SIZE: 30,
  AMMO_START_RESERVE: 60,  // 开局备弹（2 个弹匣）
  AMMO_MAX_RESERVE: 120,   // 备弹上限
  AMMO_PICKUP_RADIUS: 2.9, // 骑过弹药包自动拾取半径
  AMMO_DROP_LIFETIME: 45,  // 弹药包存在秒数
  AMMO_DROP_MAX: 16,       // 场上最多同时存在的弹药包
  RELOAD_TIME: 1.65,
  RECOIL_PITCH: 0.013,     // 每发镜头上跳（弧度）
  RECOIL_YAW: 0.005,       // 每发水平随机偏移（弧度）
  RECOIL_RECOVER: 5.2,     // 后坐恢复速度
  CROSSHAIR_BLOOM: 0.15,   // 每发准星扩散增量

  // V 键瞄准镜（ADS）；右键不再用于开镜，避免浏览器右键手势误触
  SCOPE_FOV: 26,           // 开镜视野（基准 72）
  ADS_SENS: 0.55,          // 开镜时鼠标灵敏度倍率
  ADS_RECOIL_MULT: 0.62,   // 开镜时镜头上跳倍率
  ADS_BLOOM_MULT: 0.55,    // 开镜时准星扩散倍率

  // 命中分区：爆头
  HEADSHOT_MULT: 2.0,        // 爆头伤害倍率
  HEADSHOT_SCORE_MUL: 1.5,   // 爆头击杀得分倍率
  HEADSHOT_HEIGHT: 1.64,     // 佣兵头部中心离脚底高度（× 体型 scale）
  HEADSHOT_RADIUS: 0.25,     // 爆头判定球半径（× 体型 scale）
  // 贴身命中补偿：第三人称右肩相机在极近距离视差很大，补一条从骑手沿准星朝向的短射线
  POINT_BLANK_RANGE: 3.2,    // 补偿射线最大距离（米，从骑手中心起算）
  POINT_BLANK_HEIGHT: 0.35,  // 补偿射线起点高度（相对骑手 pos.y）
  POINT_BLANK_ASSIST_DEG: 18,// 贴身容错锥角：仅当准星射线与贴身射线都未命中时兜底

  // 擦弹：子弹从身边掠过时的距离阈值（米）
  NEAR_MISS_DIST: 2.6,       // 小于此距离触发破空声
  NEAR_MISS_DODGE_DIST: 1.5, // 小于此距离判定「擦身而过」加分
};

// 车载火箭
const MISSILE = {
  MISSILE_COOLDOWN: 4.8,
  MISSILE_DAMAGE: 88,
  MISSILE_RADIUS: 5.0,
  MISSILE_COUNT: 3,
  MISSILE_SPEED: 42,
  MISSILE_TURN: 8.5,
  MISSILE_LIFE: 4.0,
  MISSILE_LOCK_DEG: 22,
  MISSILE_LOCK_RANGE: 65,
  MISSILE_KNOCKBACK: 4.5,
  STUN_TIME: 1.15,         // 火箭命中后的硬直秒数
};

// 节点交互 / 撤离
const OBJECTIVE = {
  NODE_HOLD: 2.0,
  NODE_RADIUS: 9.5,
  NODE_TRIGGER_RADIUS: 52,
  NODE_PROGRESS_DECAY: 0.8,
  GATE_RADIUS: 14,
  GATE_HOLD: 1.5,
  // V1.28：撤离倒计时改为「第三节点确认时」开启，而非到正门才开——玩家必须带压突围穿过校园。
  // [PLACEHOLDER · 验证路径：test:report 断言最远节点直线通勤 < 窗口 × 0.6；
  // playtest 记录「第三节点确认 → 抵达正门」实际用时分布，P50 > 60s 则上调，P50 < 45s 且无压力则下调]
  // rationale：最远节点学二食堂 (281,-18) → 正门 (-167.5,217) 直线约 506m，
  // 巡航 12.5m/s 直线 40.5s；路径系数 1.35（绕行建筑）× 交战/起步余量 1.2 ≈ 65.6s，取 75s 留缓冲。
  EXTRACT_WINDOW: 75,
  // 撤离读条被任意伤害打断（清零）。rationale：原失败文案已要求「先清出道路」，但机制上硬冲无惩罚，
  // 文案与机制不一致；打断让「先清场或卡炮击间隙」成为真实决策。
  EXTRACT_INTERRUPT: true,
};

// 氮气槽 / 过载
const STYLE = {
  STYLE_KILL: 0.045,
  STYLE_ELITE: 0.12,
  STYLE_DODGE: 0.12,
  STYLE_HIGH_SPEED: 0.016,  // 车速 ≥ 10m/s 时每秒充能
  STYLE_FULL: 1.0,
  OVERDRIVE_TIME: 6.0,
  OVERDRIVE_SPEED_MUL: 1.2,
  OVERDRIVE_FIRE_MUL: 1.4,
  OVERDRIVE_DAMAGE_MUL: 1.25,
  OVERDRIVE_SCORE_MUL: 2.0,
};

// 扁平合并，保持现有代码的 CFG.XXX 写法
export const CFG = {
  ...RIDE,
  ...RIFLE,
  ...MISSILE,
  ...OBJECTIVE,
  ...STYLE,

  // 红方佣兵
  MAX_HOSTILES: 22,           // 场上佣兵总上限（含狙击手、追击骑手与指挥车）；V1.41 随部署数量下调
  // 区域巡逻：每名步兵在岗位周围 patrolR 内游走；发现玩家后最远追出 leashR，再远则返回岗位
  PATROL_SPEED: 1.5,          // 巡逻步行速度 m/s
  FIELD_PATROL_R: 22,         // 分散巡逻队 / 校门巡逻队的游走半径
  FIELD_LEASH_R: 48,          // 分散巡逻队的追击半径
  GARRISON_PATROL_R: 26,      // 节点驻军的游走半径
  GARRISON_LEASH_R: 64,       // 节点驻军的追击半径
  ALERT_RADIUS: 78,           // 触发节点时的警报半径（唤醒附近驻军）

  // 地标发现
  DISCOVERY_DIST: 34,
};

// 红方佣兵类型表（生命 / 速度 / 射程 / 发现距离 / 瞄准 / 点射 / 伤害 / 命中率 / 弹药掉落）
// V1.40 难度下调：单名敌人的威胁约为调整前的一半（命中率与伤害下调、瞄准与射击间隔拉长、发现距离缩短）。
// 敌人全部在开局就位、分区巡逻，不再中途刷兵（见下方 GARRISONS / DEPLOY）。
export const HOSTILE_KINDS = {
  walker: {
    label: '步枪手', speed: 2.4, hp: 60, scale: 1.0, range: 28, detect: 50,
    aimTime: 0.6, cooldown: 1.3, burst: 3, shotInterval: 0.22, damage: 4, accuracy: 0.52, score: 100, ammoDrop: 12,
  },
  runner: {
    label: '突击手', speed: 3.6, hp: 40, scale: 0.94, range: 20, detect: 44,
    aimTime: 0.45, cooldown: 1.0, burst: 3, shotInterval: 0.15, damage: 3, accuracy: 0.42, score: 150, ammoDrop: 10,
  },
  elite: {
    label: '重装兵', speed: 1.9, hp: 140, scale: 1.12, range: 34, detect: 56,
    aimTime: 0.8, cooldown: 1.8, burst: 4, shotInterval: 0.22, damage: 6, accuracy: 0.56, score: 400, ammoDrop: 30,
  },
  sniper: {
    label: '狙击手', speed: 1.3, hp: 55, scale: 1.04, range: 95, detect: 115,
    aimTime: 2.2, cooldown: 3.6, burst: 1, shotInterval: 0.2, damage: 15, accuracy: 0.66, score: 300, ammoDrop: 20,
  },
  rider: {
    label: '追击骑手', speed: 12.5, hp: 80, scale: 1.06, range: 34, detect: 110,
    aimTime: 0.7, cooldown: 1.6, burst: 2, shotInterval: 0.18, damage: 5, accuracy: 0.4, score: 300, ammoDrop: 20,
  },
  command: {
    label: '装甲指挥车', speed: 6.2, hp: 650, scale: 1.38, range: 62, detect: 190,
    aimTime: 1.0, cooldown: 2.5, burst: 3, shotInterval: 0.24, damage: 7, accuracy: 0.4, score: 2500, ammoDrop: 40,
  },
};

// 增援编成：按已启动节点数取下标
export const REINFORCEMENTS = {
  starter: [['walker', 3]],
  node: [
    [['walker', 3]],
    [['walker', 4], ['runner', 1]],
    [['walker', 5], ['runner', 2], ['elite', 1]],
  ],
  // V1.9：三处节点使用不同增援编成（按已启动节点数取档）
  byNode: {
    west: [
      [['walker', 3], ['runner', 2]],
      [['walker', 3], ['runner', 3]],
      [['walker', 4], ['runner', 4]],
    ],
    library: [
      [['walker', 2], ['elite', 1]],
      [['walker', 2], ['elite', 2]],
      [['walker', 3], ['elite', 2]],
    ],
    canteen: [
      [['runner', 3], ['elite', 1]],
      [['runner', 3], ['walker', 2], ['elite', 1]],
      [['runner', 4], ['walker', 2], ['elite', 1]],
    ],
  },
  extraction: [['walker', 4], ['runner', 2], ['elite', 1]],
};

// 开局部署（V1.40）：全部红方在开局一次性就位，之后不再刷兵；数量按难度预设的 spawnMul 缩放。
export const DEPLOY = {
  starter: 1,      // 校门内侧的巡逻队（步枪手）
  field: 6,        // 全校区散兵：在全校可行走区域最远点采样，不再锁在节点/主路附近
  riders: 1,       // 待命的追击骑手（学二食堂节点触发 / 撤离阶段驶出）
};
// 三处应急电源的驻军（狙击手数量取 NODES[].snipers）
export const GARRISONS = {
  west: [['runner', 1]],
  library: [['elite', 1]],
  canteen: [['runner', 1]],
};
// 待命单位（追击骑手 / 装甲指挥车）的停车点：开局就停在这里，到相应阶段后驶出
export const POSTS = {
  riders: { x: -100, z: -60 },
  command: { x: -100, z: 100 },
};

// 生命 / 回血
export const PLAYER_HEALTH = {
  MAX: 100,
  REGEN_DELAY: 7.0,   // 脱战秒数
  REGEN_RATE: 3.0,    // 每秒
  REGEN_CAP: 50,      // 自然恢复上限（节点/检查点可超过）
  NODE_HEAL: 20,      // 启动节点回血
};

// 难度预设：影响敌人命中率、伤害、开局驻军数量与自然回血
// 方向约束：accuracyAdd 与 damageMul 必须同向。低难度要减少「受击次数」（红闪/震屏/方向弧的
// 触发频率），高难度要增加；反过来会让新手被命中得更频繁、噩梦反而更安静。
// 以步枪手 accuracy 0.52 / damage 4 计，单发期望伤害（未计距离与车速修正）：
//   新兵  (0.52-0.12) × (4×0.60) = 0.96
//   老兵   0.52       × 4        = 2.08
//   噩梦  (0.52+0.06) × (4×1.20) = 2.78
export const DIFFICULTIES = {
  recruit: { label: '新兵', desc: '敌人伤害 ×0.6 · 驻军更少 · 命中率更低 · 回血更宽裕', accuracyAdd: -0.12, damageMul: 0.6, spawnMul: 0.75, regenMul: 1.25, regenCap: 70 },
  veteran: { label: '老兵', desc: '标准伤害与驻军 · 标准命中与回血', accuracyAdd: 0.0, damageMul: 1.0, spawnMul: 1.0, regenMul: 1.0, regenCap: 50 },
  nightmare: { label: '噩梦', desc: '敌人伤害 ×1.2 · 驻军更多 · 命中更准 · 回血更少', accuracyAdd: 0.06, damageMul: 1.2, spawnMul: 1.3, regenMul: 0.7, regenCap: 35 },
};

export const COLORS = {
  night: 0x040912,
  fog: 0x07111e,
  cyan: 0x46e8ff,
  cyanDim: 0x1e8da6,
  gold: 0xff9a3c,
  goldHot: 0xffc26a,
  warm: 0xffc88a,
  red: 0xff4138,
  redHot: 0xff1f18,
  green: 0x77e08b,
  mist: 0x9cc7dd,
};

export const NODES = [
  { id: 'west', order: 1, name: '西操场应急电源', short: '西操场', x: -415, z: -43, blurb: '开阔地 · 突击手与狙击手', tacticLabel: '开阔地 · 突击手与狙击手', snipers: 1, riders: 0, radio: '西操场方向，红方突击手正在逼近，注意侧翼与制高点狙击手。' },
  { id: 'library', order: 2, name: '图书馆前应急电源', short: '图书馆前', x: -182, z: 58, blurb: '制高点 · 双狙击手封锁', tacticLabel: '制高点 · 双狙击手封锁', snipers: 2, riders: 0, radio: '图书馆制高点发现两名狙击手，红色激光是锁定警告。' },
  { id: 'canteen', order: 3, name: '学二食堂·公寓区应急电源', short: '学二食堂', x: 281, z: -18, blurb: '窄路 · 追击骑手伏击', tacticLabel: '窄路 · 追击骑手来袭', snipers: 1, riders: 1, radio: '红方骑手已从停车点出动，准备近战甩尾。' },
];

export const GATE = {
  id: 'gate',
  name: '正门撤离区',
  short: '正门撤离',
  x: -167.5,
  z: 217,
};

export const START = {
  x: -168,
  z: 196,
  y: 1.15,
  yaw: 1.45,
  pitch: -0.1,
};

/** 开局落点：正门外侧，朝向校门。沿地面箭头穿过正门后才进入战斗。 */
export const START_GATE = {
  x: -167.5,
  z: 242,
  y: 1.15,
  yaw: 0,
  pitch: -0.04,
};

export const KEYMAP_DEFAULT = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  up: 'Space',
  boost: 'ShiftLeft',
  reload: 'KeyR',
  missile: 'KeyX',
  aim: 'KeyV',
  view: 'KeyF',
  holdBreath: 'KeyC',
  interact: 'KeyE',
  overdrive: 'KeyQ',
  dismount: 'KeyG',
  knife: 'KeyZ',
};

export const KEY_LABELS = {
  forward: '油门',
  back: '刹车 / 倒车',
  left: '左转',
  right: '右转',
  up: '手刹',
  boost: '冲刺',
  reload: '换弹',
  missile: '车载火箭',
  aim: '瞄准镜',
  view: '第一 / 第三人称',
  holdBreath: '屏息（开镜）',
  interact: '交互',
  overdrive: '氮气过载',
  dismount: '下车 / 上车',
  knife: '步战切换步枪 / 刀',
};

/**
 * 三套美术预设：不只是日照滑杆的中间值，场景层会分别调整太阳角度/色温、
 * 半球光、补光、曝光、雾距与窗灯强度。滑杆依然保留为自定义光照。
 */
export const ART_PRESETS = {
  noon: { label: '正午', short: '正午', en: 'HIGH NOON', daylight: 1, note: '高太阳 · 清晰硬朗' },
  dusk: { label: '黄昏', short: '黄昏', en: 'GOLDEN HOUR', daylight: 0.5, note: '低角度暖光 · 窗灯初上' },
  night: { label: '夜间', short: '夜间', en: 'NIGHT OPS', daylight: 0, note: '月光 · 灯火 · 高反差' },
};

export const MENU_SHOTS = [
  {
    id: 'gate', label: '正门 · 主入口', sub: 'SHIJIAZHUANG TIEDAO UNIVERSITY',
    duration: 6.2, fov: 54,
    from: [-211, 12.5, 286], to: [-201, 13.5, 262],
    lookFrom: [-167.5, 8.5, 216], lookTo: [-167.5, 11, 218],
  },
  {
    id: 'library', label: '图书馆前 · 中轴', sub: 'LIBRARY PROMENADE',
    duration: 5.8, fov: 52,
    from: [-182, 58, 160], to: [-182, 52, 136],
    lookFrom: [-182, 14, 30], lookTo: [-182, 14, 30],
  },
  {
    id: 'west', label: '西操场 · 开阔地', sub: 'WEST FIELD / NODE 02',
    duration: 5.6, fov: 58,
    from: [-468, 26, -86], to: [-448, 25, -72],
    lookFrom: [-415, 2, -43], lookTo: [-415, 2, -43],
  },
  {
    id: 'canteen', label: '学二食堂 · 生活区', sub: 'DINING HALL / NODE 03',
    duration: 5.6, fov: 50,
    from: [300, 56, 90], to: [290, 50, 70],
    lookFrom: [281, 7, -25], lookTo: [281, 7, -25],
  },
  {
    id: 'overview', label: '石家庄铁道大学 · 本部校区', sub: 'MAIN CAMPUS / 932 × 628 M',
    duration: 6.4, fov: 45,
    from: [260, 150, 300], to: [200, 138, 260],
    lookFrom: [-20, 10, 5], lookTo: [-20, 10, 5],
  },
];

export const SETTINGS_DEFAULT = {
  sensitivity: 1.0,
  fov: 72,
  daylight: 0.5,      // 0 = 夜晚 · 0.5 = 黄昏 · 1 = 白天（自定义滑杆 / 预设同步值）
  artPreset: 'dusk',  // noon | dusk | night | custom
  difficulty: 'veteran',
  weather: 'clear',
  invertY: false,
  cameraShake: true,
  slowMo: true,
  volume: 0.7,
  muted: false,
  firstPerson: false,
  tutorialDone: false,
  keys: { ...KEYMAP_DEFAULT },
};

export const UPGRADES = [
  {
    id: 'cooling',
    tag: '枪械',
    tone: 'cyan',
    title: '散热效率 +20%',
    subtitle: 'M4A1 升温更慢',
    desc: '步枪散热片上线',
    apply: (run) => { run.upgrades.cooling = (run.upgrades.cooling || 0) + 0.2; },
  },
  {
    id: 'missile',
    tag: '火力',
    tone: 'orange',
    title: '车载火箭 +2 枚',
    subtitle: '火箭巢扩容',
    desc: '火控模块上线',
    apply: (run) => { run.upgrades.missile = (run.upgrades.missile || 0) + 2; },
  },
  {
    id: 'style',
    tag: '机动',
    tone: 'green',
    title: '氮气充能 +25%',
    subtitle: '高速、连杀与闪避充能更快',
    desc: '增压回路调谐完成',
    apply: (run) => { run.upgrades.style = (run.upgrades.style || 0) + 0.25; },
  },
  {
    id: 'damage',
    tag: '枪械',
    tone: 'gold',
    title: '步枪伤害 +12%',
    subtitle: 'M4A1 单发伤害提高',
    desc: '穿甲弹芯上线',
    apply: (run) => { run.upgrades.damage = (run.upgrades.damage || 0) + 0.12; },
  },
  {
    id: 'reload',
    tag: '枪械',
    tone: 'cyan',
    title: '换弹速度 +18%',
    subtitle: '装填与拉机柄更快',
    desc: '快速装填机构上线',
    apply: (run) => { run.upgrades.reload = (run.upgrades.reload || 0) + 0.18; },
  },
  {
    id: 'regen',
    tag: '生存',
    tone: 'green',
    title: '野战恢复 +1 级',
    subtitle: '自然回血上限 +15 · 恢复速度 +25%',
    desc: '战地急救包上线',
    apply: (run) => { run.upgrades.regen = (run.upgrades.regen || 0) + 1; },
  },
];

export const RANKS = [
  { id: 'S', label: 'S', min: 6800, title: '校园清道夫' },
  { id: 'A', label: 'A', min: 4400, title: '铁骑王牌' },
  { id: 'B', label: 'B', min: 2600, title: '应急骑手' },
  { id: 'C', label: 'C', min: 0, title: '实习骑手' },
];

export const AUDIO_STATE = {
  EXPLORE: 0,
  COMBAT: 1,
  EXTRACT: 2,
};
