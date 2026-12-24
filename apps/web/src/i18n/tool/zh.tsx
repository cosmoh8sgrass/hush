import { AB_LEAD_LAYERS, AB_MAX_BLOCK_SECONDS, AB_SHORTEST_BLOCK_SECONDS } from '@u1-hush/core';
import type { PrintPause } from '@u1-hush/core';
import { levelNameIn } from '../../lib/levels';
import { zh as common } from '../common/zh';
import { zh as format } from '../formats/zh';
import type { ToolTexts } from './en';

/** The names in a sentence of the engine: "PETG and TPU". */
const names = (list = ''): string => format.list(list.split(/, | and /));
/** Of the page's own limits there is no name to say. */
const byLevel = (level: string | null): string => (level === null ? '按你的自定限制' : `按 ${level} 档`);
const which = (days: string | null, number: number | null): string => `安静时段${number === null ? '' : ` ${number}`}${days ? `（${days}）` : ''}`;

const PROTECT = '保护表面质量';
const AUX_FAN = '限制辅助风扇';
const COVER_FAN = '降低顶盖风扇';
const WHOLE = '整个打印';
const IMPORT = '文件，导入，导入预设';

function pause(pauses: readonly PrintPause[], clock: (seconds: number) => string, timed: boolean): string | null {
  if (pauses.length === 0) return null;
  const quiet = timed ? pauses.filter((each) => each.quiet) : [];
  const told = quiet.length > 0 ? quiet : pauses;
  const named = told.slice(0, 3).map(({ layer, at }) => `第 ${layer + 1} 层（约 ${clock(at)}）`);
  const where = told.length > 3 ? `${named.join('、')}等 ${told.length} 处` : format.list(named);
  const hours = quiet.length === 0 ? '' : quiet.length === 1 ? '，正好在安静时段内' : '，都在安静时段内';
  return `这个打印会在${where}暂停${hours}，要等有人按继续才会接着打。${timed ? '之后的安静时段是按马上继续来安排的。' : ''}`;
}

/** A sentence stays on one line here: where a line of markup ends, the page would show a space. */
export const zh: ToolTexts = {
  page: {
    title: '处理文件',
    lede: '拖入切好的文件，马上就能看到安静打印要多花多少时间。文件不会离开这个浏览器。',
    yours: '你的文件',
    levels: '三个安静档位，\u200b也可以自己设定',
    notSliced: (name) => `“${name}”不是切好的文件。Hush 能读取 .gcode 和 .gcode.3mf。请在 Snapmaker Orca 里切片，再导出 G-code。`,
  },

  drop: {
    title: '把切好的文件拖到这里',
    hint: (
      <>
        Snapmaker Orca 导出的 <code>.gcode</code> 或 <code>.gcode.3mf</code> 文件，可以一次拖多个
      </>
    ),
    choose: '选择文件',
    watch: '盯着一个文件夹',
    watchAgain: (folder) => `继续盯着 ${folder}`,
    watchNote: '盯着一个文件夹时，切片软件每导出一个文件，旁边就会多一份安静的副本。',
    watchOther: (link) => <>{link('换一个文件夹')}。</>,
    install: (link) => <>{link('把 Hush 安装成应用')}，就能直接用它打开打印文件，断网也行。</>,
    samples: '手边没有文件？用样品试一试。',
    sampleNames: { four: '四色样品', one: '单色样品' },
    sample: (layers, toolChanges) => `${layers} 层，${toolChanges === 0 ? '不换工具头' : `换工具头 ${toolChanges} 次`}`,
    loading: '正在加载样品',
    samplesNote: '这些测试件由本项目用 Snapmaker Orca 为 U1 切片，从本站加载。',
  },

  file: {
    about: ({ sample, restored, size, plates }) => `${sample ? '样品，' : ''}${restored ? '这是 Hush 的安静文件，已还原成原始切片。' : ''}${size}${plates > 1 ? `，${plates} 块打印板` : ''}`,
    saveSliced: '保存原始切片',
    another: '换一个文件',
  },

  open: {
    refused: 'Hush 处理不了这个文件。',
    planning: '正在规划你的打印。',
    stages: { reading: '正在读取文件', sliced: '正在规划原始切片', quiet: '正在规划安静版本' },
    progress: '进度',
    moment: '请稍等',
    download: '下载安静文件',
    downloadWaiting: '下载带等待的文件',
    unchanged: '不需要改动：直接打印原来的文件就行。',
    saved: '已保存。',
    savedWaiting: (at) => `已保存。现在按下开始，${at} 就会开打。`,
    howToPrint: '怎样打印它',
    making: '正在生成文件',
    notU1: '这个文件不是为 U1 切片的。',
    breaksOff: '这个文件缺了一部分。',
    stopped: '计算中断了。',
    anyway: '仍然处理',
    anywayNote: '如果你确定这个文件是给 U1 用的，可以继续处理。',
    missing: '还差一项',
    waitFailed: '带等待的文件没能生成。',
    plates: '当前打印板',
    plate: (name) => name.replace(/^plate\s*/i, '打印板 '),
    onlyThis: '其他打印板保持原始切片',
    ready: '安静文件已准备好。',
    howQuiet: '要多安静',
    fineTune: '微调',
    details: '你的安静文件，\u200b逐个动作看',
    howToPrintQuiet: '怎样打印安静文件',
  },

  answer: {
    done: (at) => `${at} 打完。`,
    fullSpeed: '全程全速，',
    tooShort: '这个打印太短，没法比较两种模式，所以什么都没有改。',
    neverQuiet: '打印碰不到安静时段，所以什么都不用放慢。',
    allLevels: '普通和三个档位轮流，',
    inTurn: (level) => `普通和${level === null ? '自定限制' : ` ${level} 档`}轮流，`,
    whole: (level) => (level === null ? '全程按自定限制，' : `全程 ${level} 档，`),
    quietWhole: '全程安静，',
    quietFrom: (from) => `${from} 起安静，`,
    quietUntil: (to) => `安静到 ${to}，`,
    quietBetween: (from, to) => `${from} 到 ${to} 安静，`,
    quietFor: (time) => `共安静 ${time}，`,
    sameTime: '和原始切片同时打完。',
    later: (time) => `比原始切片晚 ${time}。`,
    earlier: (time) => `比原始切片早 ${time}。`,
    atMost: (time) => `如果你的喷嘴加热比 Hush 假设的快，最多会晚 ${time}。`,
    levels: (first, next) => `先是 ${first} 档，${next.map(({ level, from }) => `${from} 起换成 ${level} 档`).join('，')}。`,
    jolts: {
      same: (before) => `顿挫 ${before} 次，和原始切片一样。`,
      none: (before) => `${before} 次顿挫降为零。`,
      fewer: (before, after) => `顿挫从 ${before} 次降到 ${after} 次。`,
    },
    tooLong: (by) => `太长了，就算用原始切片，${by} 前也打不完。`,
    inTime: (by) => `能在 ${by} 前打完。`,
    loosened: (level, by) => (level === null ? `按你的自定限制，${by} 前打不完，所以放宽到刚好赶得上。` : `按 ${level} 档，${by} 前打不完，所以放宽到刚好赶得上。`),
    loosenedToAdd: (level, time) => (level === null ? `按你的自定限制会多花超过 ${time}，所以放宽到刚好够。` : `按 ${level} 档会多花超过 ${time}，所以放宽到刚好够。`),
    pause,
  },

  missing: {
    start: '请选择开始打印的日期和时间。',
    startPassed: '这个开始时间已经过了。请选晚一些的时间，或者现在开始。',
    waitTooLong: (hours) => `打印机最多可以等 ${hours} 小时。请选早一些的开始时间，或者到时自己按开始。`,
    windowTimes: (window) => `安静时段${window === null ? '' : ` ${window} `}需要开始和结束时间。`,
    windowEmpty: (window) => `安静时段${window === null ? '' : ` ${window} `}的开始和结束是同一时间。想要全程安静，请选“${WHOLE}”。`,
    window: '请至少添加一个安静时段。',
    days: '请为另一组时段至少选一天，或者把它删掉。',
    finish: '请选择最晚几点打完，或者关掉这个选项。',
    finishPassed: '要求打完的时间比开始打印还早。请选晚一些的时间。',
  },

  picker: {
    about: {
      evening: '只压住最快的移动和最猛的起停，打印时间增加很少。',
      night: '空驶更慢，加速更柔和，辅助风扇更安静，适合有人在附近睡觉时打印。',
      silent: '最慢、最柔和的档位。耗材允许时会关掉辅助风扇，打印时间会长很多。',
    },
    travel: (speed) => `空驶 ${speed} mm/s`,
    accel: (accel) => `加速度 ${accel} mm/s²`,
    ownAbout: '速度、加速度和风扇都由你自己定。',
    joltNote: '一次“顿挫”是指工具头以超过 5,000 mm/s² 的加速度起步或停下，速度变化超过 100 mm/s，桌子会把它传出去。更柔和的起停仍然会有。',
    hills: '小山画的是同一个打印在各档位的计划速度，比例相同。',
    noTime: '不增加时间',
    cost: (added, finish) => (
      <>
        {added} {finish}{'\u00a0'}打完
      </>
    ),
    jolts: (before) => `顿挫 ${before} 次`,
    become: '变为',
    waiting: '正在计算',
    caps: '每个档位限制了什么',
    capsCaption: '每个档位的限制，与 Hush 实际使用的一致',
    limit: '限制',
    selected: '（已选）',
    capsNote: '“同原始切片”表示 Hush 不动这一项。挤出量、温度和零件的形状从不改动。',
  },

  own: {
    rows: {
      travelSpeed: { label: '空驶速度', hint: '线与线之间的移动，以及去停靠处的路' },
      printSpeed: { label: '打印速度', hint: '挤出材料的移动' },
      accel: { label: '加速度', hint: '工具头起步和停下有多猛，大部分敲击声来自这里' },
      auxFanMax: { label: '辅助风扇', hint: '腔体侧面的风扇' },
      coverFanMax: { label: '顶盖风扇', hint: '腔体变热时，打印机仍会把它调高' },
      partFanMax: { label: '部件风扇', hint: '它冷却零件。只有悬空部分差一点也没关系时才调低' },
    },
    follows: (level) => `拐角和 Z 移动按 ${level} 档。`,
    back: (level) => `恢复 ${level} 档的数值`,
    avoid: '要避开的速度',
    avoidNone: '无',
    avoidWrong: '请先写较慢的速度，例如 120-180，最高 500。',
    avoidHint: (check) => <>你的打印机在哪段速度特别响，就填哪段。本来会落在这段里的移动，会改用较慢的那一端。用{check('速度检查')}可以找出来。</>,
  },

  extras: {
    title: '其他选项',
    time: '按时打完',
    timeAbout: '如果选的档位会花太长时间，Hush 会把限制放宽，刚好赶得上，不多放。',
    which: '哪种时间',
    doneBy: '最晚打完',
    addAtMost: '最多增加',
    surface: PROTECT,
    surfaceAbout: '外墙保持切片时的速度和加速度，所以也和原始切片一样响。',
    surfaceDefault: {
      whole: '整个打印都安静时，默认关闭：每一层都同样放慢，中途没有变化需要掩盖。',
      hours: '设了安静时段时，默认打开：放慢的外墙挨着没放慢的外墙，光泽可能看得出差别。',
      ab: 'A/B 测试时，默认关闭：测试应该听到档位能放慢的每一个动作。',
    },
    auxFan: AUX_FAN,
    auxFanAbout: (level, share, partFanFree) => {
      if (share === null) return `${level} 档不改动辅助风扇，所以在这个档位没有作用。`;
      const what = share <= 0 ? `耗材允许时，${level} 档会关掉辅助风扇。` : `${level} 档把辅助风扇限制在 ${share}%。`;
      return partFanFree ? `${what}部件风扇保持原始切片的设置。` : what;
    },
    coverFan: COVER_FAN,
    coverFanAbout: (level, share) =>
      share === null
        ? `${level} 档不改动它，所以在这个档位没有作用。`
        : `装了顶盖时：它的风扇${share <= 0 ? '一开始是关着的' : `从 ${share}% 开始`}，而 Snapmaker 的每个预设都要求 60%。腔体变热时，打印机仍会自己把它调高。`,
    light: '安静时关掉腔体灯',
    lightAbout: '适合放在卧室里的打印机。关灯后摄像头什么都看不见：如果要拍延时摄影，或者想让打印机发现打印失败，请让灯开着。',
    ab: 'A/B 测试（配合噪音测量使用）',
    abAbout: `前 ${AB_LEAD_LAYERS} 层按原始切片打印。之后普通和安静档位轮流，每段大约 ${Math.round(AB_SHORTEST_BLOCK_SECONDS / 60)} 到 ${AB_MAX_BLOCK_SECONDS / 60} 分钟，这样一次打印就能比较两者。请选一个外观不均匀也没关系的打印件。`,
    abAll: '在这一次打印里试完三个档位',
    abAllAbout: '安静的测试段依次使用 Evening、Night 和 Silent，噪音测量会告诉你哪个档位就够用了。最好用 40 分钟以上的打印：每个档位都需要自己的测试段。',
  },

  reuse: {
    remembers: '这个浏览器会记住你的设置，下次打印时继续用。',
    link: '复制这些设置的链接',
    linkCopied: '链接已复制',
    startOver: '恢复默认',
    command: '同样的设置，写成命令',
    copy: '复制',
    copied: '已复制',
    preset: '同样的设置，做成切片预设',
    presetAbout: (name) => <>{name}：这个文件所用的预设，其中每个速度和加速度都不超过你选的档位。它会放慢整个打印，所以只想在安静时段放慢时，请继续用安静文件。</>,
    savePreset: '保存预设',
    presetNote: `在切片软件里：${IMPORT}。然后在“工艺”里选择它。`,
  },

  presets: {
    title: '也可以\u200b直接切成安静的',
    lede: (number, slicer) => `把 Hush 加进切片软件，像其他工艺预设一样选用。${slicer} 为 U1 自带的 ${number} 个预设，每个都有一个安静版。`,
    slicer: '你的切片软件',
    get: (level) => `${level} 预设`,
    import: (slicer) => (
      <>
        在 {slicer} 里打开<strong>{IMPORT}</strong>（英文界面：File, Import, Import Configs），直接选择下载的 ZIP，不用解压。不要选“导入 ZIP 压缩文件”。
      </>
    ),
    pick: (example) => (
      <>
        在<strong>工艺</strong>（英文界面：Process）里选你常用预设的安静版，例如 <strong>{example}</strong>。然后照常切片、打印。
      </>
    ),
    note: '预设会让工具头在整个打印中都放慢。安静文件还能让热床和换工具头变轻，可以只在安静时段放慢，并且在打印之前就告诉你几点打完。',
  },

  timing: {
    when: '时间',
    whenQuiet: '什么时候要安静',
    whole: WHOLE,
    hours: '只在安静时段',
    starts: '开始打印',
    now: '现在',
    later: '稍后',
    startAt: '开始打印的日期和时间',
    wait: '现在就按开始，让打印机自己等',
    waitAbout: (time, at) =>
      `打印机会停在原地等 ${time}，加热保持关闭，到 ${at} 自动开始。文件一传到打印机就按开始：每晚按一分钟，打印就推迟一分钟。开始的时候旁边没有人，所以请先清空打印板、检查耗材、关好门。`,
    abOn: 'A/B 测试已打开：整个打印中普通和安静轮流，所以不使用安静时段。',
    otherDays: '有几天用别的时段',
    sameDays: '和其他日子一样',
    startOn: '在这几天开始的时段',
    noDay: '没有选日子',
    window: which,
    remove: (days, number) => `删除${which(days, number)}`,
    between: ['安静时段', '到', ''],
    from: '从',
    to: '到',
    level: '这个时段的档位',
    asPicked: (level) => (level === common.levels.own ? `${level}（所选）` : `${level}（所选档位）`),
    none: '没有安静时段',
    add: '添加安静时段',
    drag: (margin) => `拖动白色竖条，可以试试别的开始时间或时段。安静会提前 ${margin} 分钟开始、推后 ${margin} 分钟结束，以防打印和计划有出入。`,
    fullSpeedBy: (by) => `${by} 前开始，就能全速在安静时段之前打完。`,
    useThat: '用这个开始时间',
    morning: (at) => `打印机自己的启动流程很响，Hush 没法让它变轻。你可以现在按开始，让打印等到 ${at} 安静时段结束后再开始。`,
    letWait: '让它等',
    goodTime: '几点开始好？',
  },

  starts: {
    none: '未来 24 小时内，不管几点开始都会碰到安静时段。',
    all: '未来 24 小时内，不管几点开始都不会多花时间。',
    free: (spans) => `${spans.map((span) => ('at' in span ? `${span.at} ` : 'until' in span ? `${span.until} 之前` : `${span.from} 到 ${span.to} `)).join('或 ')}开始，不会多花时间。`,
    chart: '不同开始时间多花的分钟数。',
    start: (at) => `${at} 开始`,
    done: (at, late) => `${at} 打完${late ? '，太晚了' : ''}`,
  },

  timeline: {
    label: '时间轴上的打印',
    sliced: '原始切片',
    own: '自定',
    quietHours: '安静时段',
    quiet: '安静',
    fromTo: (what, from, to) => `${what} ${from} 到 ${to}`,
    pressStart: '按开始',
    now: '现在',
    begins: '开打',
    start: '开始',
    pauses: '暂停',
    layer: (layer) => `第 ${layer} 层`,
    standsStill: (time) => `原地等 ${time}`,
    pausesAt: (layer) => `在第 ${layer} 层暂停`,
    startUp: '启动流程：加热和归零',
    layers: (what, from, to) => `${what}，第 ${from} 到 ${to} 层`,
    stretch: (what, from, to, time) => `${what}，${from} 到 ${to}（${time}）`,
    finishBy: '最晚打完',
    hoursBegin: '安静时段开始',
    hoursEnd: '安静时段结束',
    startsAt: '开始打印',
    nowAt: (at) => `现在，${at}`,
  },

  many: {
    watching: (folder) => `正盯着 ${folder}，`,
    files: (number, level) => `${byLevel(level)}处理 ${format.number(number)} 个文件，`,
    makingOne: '正在处理一个。',
    makingNumber: (number) => `正在处理第 ${number} 个。`,
    nothingYet: '还没有新文件。',
    made: (number) => `已生成 ${format.number(number)} 个安静文件。`,
    allReady: '全部完成。',
    ready: (number) => `已完成 ${format.number(number)} 个。`,
    folderAbout: (level) => `从切片软件导出到这个文件夹，文件旁边就会出现一份${byLevel(level)}处理的安静副本。这个页面开着时才有效。`,
    total: (time, less) => `合计比原始切片${less ? '少' : '多'}花 ${time}。`,
    planning: '每个文件都会逐个动作规划，一个接一个。',
    saveAll: '全部保存',
    stop: '不再盯着',
    other: '换别的文件',
    tell: '有文件完成时通知我',
    savedIn: (folder) => `已保存到 ${folder}。`,
    saved: '已保存。',
    notAllSaved: '有些没能保存：',
    notSaved: (name) => `${name} 没能保存：`,
    fromExport: '安静时段按“导出后马上开始打印”来安排。',
    fromNow: '安静时段按“每个打印现在就开始”来安排。',
    fromThen: '安静时段按“每个打印都在那个时间开始”来安排。',
    unreadable: '文件夹无法读取。',
    yours: '你的文件',
    caption: '你的文件，以及每个文件按原始切片和安静打印各要多久',
    file: '文件',
    sliced: '原始切片',
    quiet: '安静',
    jolts: '顿挫',
    quietFile: '安静文件',
    nothingExported: '开始盯着以后，还没有导出过文件。',
    before: (number) => `之前已经有 ${format.number(number)} 个打印文件。`,
    makeBefore: (number) => (number === 1 ? '把它也处理了' : '把它们也处理了'),
    order: '先打哪个？',
    changesCount: '改动从下一个文件开始生效，已经生成的文件不变。',
    making: '正在生成',
    done: '已保存',
    save: '保存',
    waiting: '等待中',
    isReady: (name) => `${name} 已完成`,
    noLonger: '打印时间和原始切片一样。',
    longer: (time) => `比原始切片多花 ${time}。`,
    alreadyThere: (name) => `${name} 已经存在，而且不是 Hush 生成的，所以没有动它。`,
  },

  queue: {
    most: (number) => `最多可以给 ${number} 个打印排顺序。`,
    doneAt: (at, sooner) => (
      <>
        全部在 {at} 打完{sooner === null ? '，没有哪种顺序比你现在的更早打完。' : `，比你现在的顺序早 ${sooner}。`}安静时段里不需要有人去换打印板。
      </>
    ),
    times: (from, to) => (
      <>
        {from} 到 {to}
      </>
    ),
    about: ({ quiet, longer, pauses, loudStart }) =>
      `${quiet === null ? '全速' : `安静 ${quiet}${longer === null ? '' : `，多花 ${longer}`}`}${pauses ? '，夜里会暂停等你' : ''}${loudStart ? '，很响的启动流程落在安静时段里' : ''}`,
    numbered: '文件已按这些开始时间生成，并按这个顺序编号。',
    oneStart: '重新都按同一个开始时间生成',
    makeEach: '让每个文件对应自己的开始时间',
    calendar: '把开始时间放进日历',
    left: (list) => `没有排进去：${list}。有几块打印板的文件其实是几个打印，请单独打开它。`,
  },

  calendar: {
    done: (name) => `3D 打印完成：${name}`,
    start: (name) => `开始 3D 打印：${name}`,
    change: (off, on) => `换打印板：取下 ${off}，放上 ${on}`,
    printed: ({ start, finish, quiet }) => `${start} 开始，${quiet.length > 0 ? `${quiet.map(([from, to]) => `${from} 到 ${to}`).join('、')} 安静，` : ''}${finish} 完成。这是 Hush 的预测。`,
    next: ({ name, start, finish, number, of }) => `${start} 开始打印 ${name}，Hush 预计 ${finish} 完成。第 ${number} / ${of} 个。`,
    last: ({ finish, of }) => `${of} 个打印中的最后一个，Hush 预计 ${finish} 完成。`,
  },

  tiles: {
    simulated: '模拟得出',
    counted: '计数得出',
    speed: '最高速度',
    accel: '加速度',
    zAccel: 'Z 加速度',
    toolChanges: '放慢的换工具头',
    changed: (from, to) => `从 ${from} 降到 ${to}`,
    unchanged: '整个打印。没有哪一层是安静的，所以什么都没改。',
    scope: { whole: 'Hush 能控制的动作中的最高值。', quiet: '安静部分里，Hush 能控制的动作中的最高值。' },
    notLowered: '这个档位没有降低它。',
    stillReached: (value, unit) => `Hush 改不了的动作达到 ${value} ${unit}，见下面的列表。`,
    zReversals: (number) => `统计了 ${number} 次 Z 换向。`,
    of: (some, all) => `${some} / ${all}`,
    noToolChanges: '这个打印不换工具头。',
    dock: (speeds) => `停靠动作限制在 ${speeds.join(' 和 ')} mm/s。`,
    dockFree: '这个档位不改动停靠动作。',
    avoided: (bands) => `在 ${bands} mm/s（你的打印机特别响的速度）的时间`,
    avoidedAbout: '只算安静的层。剩下的是工具头加速和减速时经过这段速度的时间，以及速度不由 Hush 设定的动作。',
  },

  replay: {
    title: '你会听到什么',
    sliced: '原始切片',
    hush: '用 Hush',
    jolts: () => '次顿挫',
    where: { whole: '统计这个打印的所有层。', quiet: '只统计安静的层。' },
    press: '点一层，看一看、听一听。',
    picture: { whole: '整个打印都是安静的', quiet: '彩色部分：安静的层' },
    layer: (layer, of, at) => (
      <>
        第 {layer} / {of} 层，{at}
      </>
    ),
    layerSaid: (layer, at, sliced, quiet) => `第 ${layer} 层，${at}：原始切片 ${sliced} 次顿挫，用 Hush ${quiet} 次`,
    lines: 'Hush 在这一层改了什么，逐行看',
    failed: '这一层没能回放：',
    planning: '正在规划这一层。',
    perMinute: '每分钟顿挫次数',
    layers: (from, to) => (from === to ? `第 ${from} 层` : `第 ${from}–${to} 层`),
    asSliced: '原始切片',
    leftAsSliced: '保持原样',
    withHush: '用 Hush',
  },

  lines: {
    about: (changed, all, layer) =>
      `第 ${layer} 层共 ${all} 行，改了 ${changed} 行。喷嘴走到哪里、挤出多少、温度多高，都和切片时完全相同。在文件里，每个改过的行末尾都保留着原来的数值，“撤销”就是靠它把文件一个字节不差地还原的。`,
    show: '显示',
    all: (number) => `全部 ${number}`,
    label: '改过的行',
    line: '行',
    sliced: '原始切片',
    quiet: '安静文件',
    words: '说明',
    notThere: '原来没有',
    showAll: (number) => `显示全部 ${number} 行`,
    kinds: { speed: '速度', softness: '柔和起停', bed: '热床', tool: '换工具头', fan: '风扇', light: '灯', screen: '屏幕' },
    edit: {
      ownSpeed: (speed) => `恢复它自己的速度，${speed} mm/s`,
      speed: (change) => `速度 ${change}`,
      accel: (change) => `加速度 ${change}`,
      corners: (change) => `拐角速度 ${change}`,
      topForToolChange: (change) => `最高速度 ${change}，用于换工具头`,
      topAsBefore: (change) => `最高速度 ${change}，恢复到换之前`,
      smoothing: '平滑设置按比例保持',
      accelLowered: '加速度已降低',
      bedAccel: (change) => `热床加速度 ${change}`,
      bedSpeed: (change) => `热床速度 ${change}`,
      sideFan: (change) => `辅助风扇 ${change}`,
      partFan: (change) => `部件风扇 ${change}`,
      coverFan: (change) => `顶盖风扇 ${change}`,
      lightOff: '腔体灯关闭',
      lightOn: '腔体灯重新打开',
      progress: '屏幕上的进度和剩余时间',
    },
  },

  video: {
    save: '保存为视频',
    silent: '没有声音。在上面选一边，视频里就有它的电机声。',
    heard: (side) => `带“${side}”的电机声。`,
    making: '正在制作视频',
    takes: '正在制作视频，播放多久就需要多久。',
    stop: '停止',
    left: (seconds) => `还剩 ${seconds} 秒`,
    ready: (name) => `视频：${name}`,
    keep: (bytes) => `保存，${format.bytes(bytes)}`,
    discard: '放弃',
    failed: '视频没有做成：',
    layer: (layer, of) => `第 ${layer} / ${of} 层`,
    partOfLayer: (layer, of) => `第 ${layer} / ${of} 层的一段`,
    calculated: '根据打印文件算出来的，不是打印机的录像。',
    calculatedWithTones: '画面和声音都是根据打印文件算出来的，不是打印机的录像。',
    slow: '慢',
    fast: '快',
    done: (seconds) => `${format.decimal(seconds, 1)} 秒完成`,
  },

  from: {
    title: '顿挫从哪里来',
    whole: (jolts) => `整个打印按原始切片有 ${jolts} 次顿挫。`,
    sources: {
      'outer-wall': '外墙',
      'inner-wall': '内墙',
      infill: '稀疏填充',
      'solid-infill': '实心填充',
      'gap-infill': '填缝',
      'top-surface': '顶面',
      'bottom-surface': '底面',
      bridge: '桥接',
      support: '支撑',
      'skirt-brim': '裙边和 Brim',
      'prime-tower': '擦拭塔',
      travel: '空驶',
      'tool-change': '换工具头',
      other: '其他',
    },
    advice: '下次切片时',
    noAdvice: '对我们的测试件有帮助的切片设置，这个文件都已经用上了。',
    setting: ({ id }, hops) =>
      ({
        hops: {
          where: '打印机设置，每个挤出机。',
          setting: 'Z轴抬升，仅表面抬Z：',
          value: '仅顶面',
          why: `在这个打印里，热床要降下再升起 ${format.number(hops)} 次。改了以后，只有经过顶面时才会这样，因为那里的划痕看得见。请先用小件试一试：抬升也能让喷嘴避开翘起的边角。`,
        },
        solid: {
          where: '强度，填充。',
          setting: '内部实心填充图案：',
          value: '同心',
          why: '沿着轮廓走的线，掉头次数比来回走的线少。',
        },
        combined: {
          where: '强度，高级。',
          setting: '合并填充：',
          value: '打开',
          why: '稀疏填充每隔一层打印一次，厚度加倍。墙保持不变。',
        },
        honeycomb: {
          where: '强度，填充。',
          setting: '稀疏填充图案：',
          value: '自适应立方体',
          why: '在试过的图案里，蜂窝的顿挫最多，最多达到网格的两倍。',
        },
      })[id],
    savePreset: '保存为切片预设',
    zHopByHand: 'Z轴抬升属于打印机设置，请手动修改。',
    tried: (settings) => (
      <>
        在我们的七个测试件上，只在顶面抬升，热床的动作减少了 78% 到 100%。同心填充加上合并填充，顿挫减少了 14% 到 72%，Night 档的打印时间缩短了 2% 到 18%。{settings('查看我们试过的所有设置')}
      </>
    ),
    compare: '重新切片了？比较这两个文件',
  },

  notChanged: {
    title: 'Hush 改不了的部分',
    none: '在安静的部分里，模拟没有发现超过这个档位限制的动作。',
    some: '在安静的部分里，这些动作仍然超过这个档位的限制。',
    why: (reason) =>
      ({
        'protected-surface': '外墙保持了切片时的速度和加速度，这样看得见的表面从下到上都一样。',
        'tool-change': '打印机换工具头时用的是它自己固定的加速度，打印文件改不了。Hush 能让这些动作慢下来，但没法让起停更柔和。',
        'print-end-park': '打印结束时，打印机用它自己固定的加速度停放工具头，打印文件改不了。Hush 能让这些动作慢下来，但没法让起停更柔和。',
        'first-use-wipe': '每个工具头第一次使用时，打印机会按自己的速度和加速度冲刷并擦拭喷嘴，打印文件改不了。',
        wipe: '擦拭的速度 Hush 不改，因为耗材回抽用的也是这个速度。这些擦拭路径比较长，速度超过了空驶限制。在切片软件里把擦拭距离设短一些，就不会超过。',
        other: '有些本该放慢的动作仍然超过限制。这是 Hush 的错误，请反馈给我们，并附上文件。',
      })[reason],
    howMuch: (moves, time, speed, accel) => `${format.number(moves)} 个动作，共 ${time}，最高 ${speed} mm/s 和 ${accel} mm/s²`,
    fans: '热端、主板和电源的风扇，打印文件同样管不到，所以 Hush 不去动它们。',
  },

  charts: {
    withHush: (level) => `用 Hush（${level}）`,
    scope: { quiet: '只包括安静的部分。', layers: '所有层。', whole: '整个打印。' },
    printCap: (speed) => `打印限制 ${speed}`,
    travelCap: (speed) => `空驶限制 ${speed}`,
    cap: (accel) => `限制 ${accel}`,
    loud: '这里很响',
    speed: { title: '各速度所用的时间', about: '每个动作的模拟工具头速度，处理前后对比。', quantity: '速度' },
    accel: { title: '各加速度所用的时间', about: '每个动作加速或减速的模拟时间。', quantity: '加速度' },
  },

  changes: {
    title: '改了什么',
    nothing: '什么都没改。安静文件和你拖进来的文件一样。',
    loosened: (level) => `${level}（已放宽）`,
    edits: {
      feedRatesCapped: (number) => `${format.number(number)} 个动作降低了速度`,
      accelLinesCapped: (number) => `${format.number(number)} 处加速度调低`,
      toolChangesWrapped: (number) => `${format.number(number)} 次换工具头降低了停靠速度`,
      fanLinesCapped: (number) => `${format.number(number)} 处风扇设置被限制`,
      coverFanLinesCapped: () => '顶盖风扇调低（如果打印机装了顶盖）',
      lightLinesAdded: (number) => `腔体灯关闭${number > 1 ? '，安静时段后重新打开' : ''}`,
      linesInserted: (number) => `新增 ${format.number(number)} 行`,
      linesChanged: (number) => `一共改了 ${format.number(number)} 行`,
    },
    settings: (surface, auxFan, coverFan) => `生成时的选项：“${PROTECT}”${surface ? '开' : '关'}，“${AUX_FAN}”${auxFan ? '开' : '关'}，“${COVER_FAN}”${coverFan ? '开' : '关'}。`,
    marked: (
      <>
        形状、挤出量和温度都没有动。每个改过或新增的行都带有 <code>; hush</code> 注释，在文件里搜索它就能找到。
      </>
    ),
  },

  warnings: {
    title: '警告',
    none: '没有。',
    engine: {
      'aux-fan-kept': (said) => {
        const [, level, share] = said.match(/so (\S+) limits .+ fan to (\d+) %/) ?? [];
        const list = said.match(/^(.+) relies on the auxiliary fan/)?.[1];
        const why = list === undefined ? '文件没有写明用的是什么耗材' : `${names(list)} 需要靠辅助风扇冷却`;
        return level === undefined ? null : `${why}，所以 ${level} 档把辅助风扇限制在 ${share}%，而不是关掉。`;
      },
      'breaks-off': common.engine.errors['breaks-off'],
      'not-u1': (said) => {
        const model = said.match(/sliced for "(.+)", not for/)?.[1];
        return `${model === undefined ? '这个文件没有写明是为哪台打印机切片的。' : `这个文件是为“${model}”切片的，不是 Snapmaker U1。`}你选择了仍然处理。Hush 加入的命令和预测的时间都以 U1 的固件为准。`;
      },
      'no-layers': () => '这个文件没有层标记（;LAYER_CHANGE），Hush 不知道在哪里改变速度才安全，所以什么都没有改。',
      'quiet-hours-not-reached': (_said, { startAt, after, utcOffsetMinutes }) =>
        `打印从 ${format.clock(startAt, utcOffsetMinutes)} 到 ${format.clockWithDay(after.finishAt, startAt, utcOffsetMinutes)}，碰不到安静时段，所以什么都没有改。`,
      'policy-changes-nothing': () => '所选的限制什么都没有限制，所以什么都没有改。',
      'light-off': () => '安静的层里会关掉腔体灯。摄像头什么都看不见：延时摄影的画面会是黑的，打印机也发现不了打印失败。',
      'ab-test-too-short': () => '这个打印太短，做不了 A/B 测试：第一个普通测试段之后已经放不下安静的测试段。什么都没有改。',
      'ab-test-few-blocks': (said) => {
        const [, room, enough, how] = said.match(/room for only (\d+) blocks .+ at least (\d+), (.+), to give/) ?? [];
        if (room === undefined) return null;
        return `这个打印只放得下 ${room} 个 A/B 测试段。噪音测量至少需要 ${enough} 个，${how?.startsWith('four') ? '每个档位四个安静段' : '其中一半是安静段'}，才能给出结论。测试段只能在层与层之间切换，所以请用层数更多的打印件。`;
      },
      'start-not-quiet': (_said, { layers }) =>
        `打印在安静时段里开始，但最初的 ${format.durationWords(Math.max(60, layers[0]?.startTime ?? 0))}和原始切片一样：打印机的启动流程（加热、归零，以及各种检查和校准）完全不动。从第一层开始才会安静。`,
      'already-slower': (_said, { policies }) => `在安静的层里，这个文件的速度本来就没有超过 ${format.list(policies.map(({ id }) => levelNameIn(common.levels, id)))} 的限制，所以没有改动任何速度。`,
      'fan-cap-risk': (said) => {
        const list = said.match(/this print uses (.+), which relies on cooling/)?.[1];
        return list === undefined ? null : `安静的层里风扇受到限制，而这个打印用的是 ${names(list)}，它很依赖冷却。第一次打印时请留意悬空部分和很小的层。选不限制风扇的档位就没有这个问题。`;
      },
      pauses: (said, { pauses, startAt, utcOffsetMinutes }) => pause(pauses, (seconds) => format.clockWithDay(startAt + seconds * 1000, startAt, utcOffsetMinutes), said.includes('The quiet hours after it')),
    },
    simulator: {
      'no-layers': () => '文件里没有 ;LAYER_CHANGE 行，所以没有进行模拟。',
      'parse-error': (said) => {
        const line = said.match(/^Line (\d+) is not/)?.[1];
        return line === undefined ? '有一个移动参数不是数字，固件会拒绝这一行。这里忽略了这个参数。' : `第 ${line} 行不是 G-code 命令，已跳过。`;
      },
      'unmodelled-command': (said) => (said.startsWith('G28') ? '打印中途的 G28（归零）没有计时，按 0 秒计算。' : `${said.split(' ')[0]} 是固件的流程，模拟不知道它要多久，按 0 秒计算。`),
      'unknown-command': (said) => `模拟不认识 ${said.split(' ')[0]} 这个命令，按 0 秒计算。`,
      'invalid-speed': () => '有一个动作的 F 不大于 0，固件会拒绝它。这里沿用了之前的速度。',
      'arc-rejected': (said) =>
        said.includes('relative mode') ? '固件不接受相对模式下的 G2/G3，已跳过。' : said.includes('with R') ? '固件不接受带 R 的 G2/G3，已跳过。' : '固件不接受没有 I、J 或 K 的 G2/G3，已跳过。',
      'unmodelled-wait': () => '打印中途的 M190（等待热床）没有计时，按 0 秒计算。',
      'invalid-m204': () => 'M204 没有可用的 S（或 P 和 T），固件会忽略它。',
      'tool-not-mapped': (said) => {
        const tool = said.match(/^T(\d+)/)?.[1];
        return tool === undefined
          ? `逻辑工具 ${said.match(/logical tool (\d+)/)?.[1] ?? '?'} 的预挤出取决于打印时怎样对应工具头，按 0 秒计算。`
          : `T${tool} 是逻辑工具，固件要到打印时才对应到工具头。模拟没有为它移动。`;
      },
      'invalid-preextrude': () => 'SM_PRINT_PREEXTRUDE_FILAMENT 需要 INDEX，固件会拒绝这一行。',
      'unknown-state': () => 'RESTORE_GCODE_STATE 指定的状态从未保存过，固件会拒绝它。',
      'invalid-limit': () => 'SET_VELOCITY_LIMIT 带有固件会拒绝的数值，这一行被忽略。',
    },
  },

  proof: {
    title: '还是你的那个打印',
    lede: '安静文件会与你的切片文件逐行对照。负责检查的部分和生成文件的部分没有共用任何代码。',
    checking: '正在检查每一行。',
    failed: '没能完成检查：',
    broken: '请不要打印这个文件，里面有不对的地方：',
    noUndo: '“撤销”没能还原出你的切片文件。',
    violations: {
      'limit-not-restored': '安静部分结束后，没有恢复原始切片的数值。',
      'limit-raised': '有一项限制比原始切片高。',
      'fan-raised': '有一个风扇转得比原始切片快。',
      'cover-settings-changed': '顶盖的设置和原始切片不同。',
      'header-misplaced': 'Hush 的文件头出现在错误的位置。',
      'forbidden-insert': '新增的一行不属于 Hush 可以加入的内容。',
      'changed-outside-layers': '层以外的地方被改动了。',
      'changed-after-print-end': '打印结束之后的内容被改动了。',
      'added-in-sliced-layer': '在不需要安静的层里新增了一行。',
      'dock-cap-not-lifted': '换工具头之后没有解除速度限制。',
      'dock-cap-misplaced': '换工具头的限制出现在错误的位置。',
      'dock-cap-leaked': '换工具头的限制在之后仍然有效。',
      'line-added': '出现了原始切片里没有的一行。',
      'line-missing': '少了原始切片里的一行。',
      'changed-in-sliced-layer': '在不需要安静的层里改动了一行。',
      'line-ending-changed': '有一处换行符被改动了。',
      'field-changed': '注释里切片软件写的一项信息被改动了。',
      'unmarked-change': '有一行被改动，却没有留下记录。',
      sequence: '各行的顺序和原始切片不同。',
      'forbidden-change': '改动了 Hush 不可以改的一行。',
      'value-invalid': '有一个数值固件不会接受。',
      'value-raised': '有一个数值比原始切片高。',
      'not-restorable': '有一行无法还原成原始切片的样子。',
      'record-wrong': '有一行的记录写的不是原始切片的数值。',
      'accel-ratio-changed': '加速度与平滑设置的比例和原始切片不同。',
      'accel-raised': '有一处加速度比原始切片高。',
      'corner-faster': '有一个动作过拐角的速度比原始切片快。',
      'feed-invented': '有一个原本没有速度的动作被加上了速度。',
      'feed-raised': '有一处速度比原始切片高。',
      'extrude-only-feed-changed': '只推动耗材的动作，速度被改动了。',
      'z-feed-changed': '只在 Z 方向的动作，速度被改动了。',
      'wipe-feed-changed': '擦拭的速度被改动了。',
      'wait-does-more': '打印前的等待里，有一行做了等待以外的事。',
      'wait-length': '打印前实际等待的时间和文件写的不一样。',
    },
    lines: ({ waitSeconds, moves, changed, lines, added }, duration) => [
      ...(waitSeconds === null ? [] : [['先原地等待：', `停 ${duration(waitSeconds)}，加热关闭，这段时间里不做别的事。`] as const]),
      ['路径相同：', `全部 ${format.number(moves)} 个动作，以同样的顺序走到同样的位置。`],
      ['用料相同：', '每个动作挤出的材料和原始切片一样多。'],
      ['温度、流量、工具头和暂停都相同。', ''],
      ['不会更快：', '没有任何速度、加速度或风扇高于你的切片。'],
      ['打印结束后，打印机恢复它自己的限制。', ''],
      ['“撤销”能还原你的切片文件，', `一个字节都不差。${format.number(lines)} 行里改了 ${format.number(changed)} 行，新增 ${format.number(added)} 行。`],
    ],
    check: '现在检查',
  },

  switches: {
    title: (number) => `${number === 1 ? '唯一一次档位切换' : `全部 ${format.number(number)} 次档位切换`}，附层数和高度`,
    caption: '档位切换，时间为预测值。',
    clock: '时间',
    layer: '层',
    height: '高度',
    change: '切换',
    fromTo: (from, to) => `${from} 换到 ${to}`,
    note: (margin) => `档位只在层与层之间切换。安静时段前后各加 ${margin} 分钟余量，只要一层碰到这个范围，就会安静打印。`,
  },

  foot: {
    picture: '保存为图片',
    calendar: '放进日历',
    follow: '在手机上跟着看',
    report: '复制文字报告',
    about: (firmware) => `使用固件 ${firmware} 的运动规划进行模拟。加热和等待的时间是估计值。Hush 不预测声音大小。图片、日历条目和报告都是英文的。`,
    estimate: (slicer, hush) => `切片软件自己对这个文件的估计是 ${slicer}。Hush 像固件那样规划每一个动作，算出原始切片要 ${hush}。`,
  },

  plain: {
    already: '你的安静文件已经是普通 G-code。',
    plate: (several) => (several ? '下载按钮会把当前显示的打印板存成这种格式。' : '下载按钮存的就是这种格式。'),
    whole: '另外保存整个 .gcode.3mf',
  },

  follow: {
    title: '在手机上跟着这个打印',
    about: '开始打印时扫一下二维码。页面会告诉你还会安静多久、几点打完，放在床头也能看。它不需要连接打印机。',
    note: '计划写在链接里 # 号后面的部分，浏览器不会把这部分发给服务器。',
    code: '二维码，打开跟踪这个打印的页面',
  },

  meter: {
    title: '用手机测量这个打印',
    open: (
      <>
        <strong>在手机上打开这个链接。</strong>扫二维码最快。它会打开噪音测量，并带上这个打印的时间表，这样就知道哪些测试段是安静的，哪些是普通的。
      </>
    ),
    tap: (
      <>
        <strong>打印安静文件，</strong>喷嘴开始打第一层时，在手机上<strong>点一下</strong>。
      </>
    ),
    leave: (
      <>
        <strong>把手机放在离打印机约 1 米的地方，</strong>直到打印结束，房间里也不要有别的变化。
      </>
    ),
    note: '时间表写在链接里 # 号后面的部分。浏览器自己留着这部分，不会发给服务器。',
    plan: (normal, quiet, level) => `测试段计划：${normal} 段普通，${quiet} 段 ${level}`,
    caption: 'A/B 测试的各段，按打印顺序排列。时间为预测值。',
    block: '段',
    mode: '档位',
    starts: '开始于',
    lasts: '持续',
    layers: '层',
    times: '从打印开始算起的预测时间，格式为时、分、秒。第一段之前的层按原始切片打印。',
    code: '二维码，打开噪音测量，并带上这个打印的时间表',
  },

  night: {
    title: '把手机放在床边，记录一整夜',
    about: '在手机上打开这个链接。它会记下夜里有多响，早上告诉你什么时候最响、当时正在打印哪一层。只记录声级，不录音，数据都留在手机里。',
    code: '夜间记录的链接，带上这个打印的时间表',
  },
};
