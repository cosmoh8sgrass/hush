import type { LinkTo } from '../en';
import { zh as format } from '../formats/zh';
import type { CommonTexts } from './en';

const damaged: ReadonlyArray<readonly [RegExp, (name: string) => string]> = [
  [/its end is missing/, () => '缺少结尾'],
  [/its directory cannot be read/, () => '目录无法读取'],
  [/"(.+)" cannot be read/, (name) => `“${name}”无法读取`],
  [/"(.+)" does not match its checksum/, (name) => `“${name}”与校验和不符`],
  [/"(.+)" cannot be unpacked/, (name) => `“${name}”无法解压`],
];

/** A sentence stays on one line here: where a line of markup ends, the page would show a space. */
export const zh: CommonTexts = {
  format,

  notice: { info: '提示', warning: '警告', error: '错误', good: '正常' },
  copy: { link: '复制链接', linkCopied: '链接已复制。', copied: '已复制。', blocked: '这个浏览器不允许复制。' },

  levels: {
    normal: '普通',
    own: '自定限制',
    asSliced: '同原始切片',
    off: '关',
    atMost: (share) => `≤ ${share}`,
    travel: (speed) => `空驶 ${speed} mm/s`,
    print: (speed) => `打印 ${speed} mm/s`,
    accel: (accel) => `加速度 ${accel} mm/s²`,
    avoid: (bands) => `避开 ${bands} mm/s`,
    auxFan: (share) => `辅助风扇 ${share}`,
    partFan: (share) => `部件风扇 ${share}`,
    coverFan: (share) => `顶盖风扇 ${share}`,
    and: '，',
    nothing: '没有任何限制',
    caps: {
      travelSpeed: { label: '空驶速度', hint: '不挤出材料的移动' },
      printSpeed: { label: '打印速度', hint: '挤出材料的移动' },
      accel: { label: 'XY 加速度', hint: '工具头起步和停下有多猛' },
      squareCornerVelocity: { label: '拐角速度', hint: '通过尖角时保持的速度' },
      zAccel: { label: 'Z 加速度', hint: 'Z 抬升时热床换向有多猛' },
      zVelocity: { label: 'Z 速度', hint: 'Z 抬升时热床的速度' },
      dockSpeed: { label: '停靠速度', hint: '换工具头前后工具头的速度' },
      auxFanMax: { label: '辅助风扇', hint: '腔体风扇的上限' },
      coverFanMax: { label: '顶盖风扇', hint: '它的最低转速。腔体变热时，打印机仍会把它调高' },
      partFanMax: { label: '部件风扇', hint: '零件冷却的上限' },
    },
  },

  chart: {
    showChart: '显示图表',
    showTable: '显示表格',
    legend: '图例',
    sliced: '原始切片',
    total: '合计',
    above: (value, unit) => `${value} ${unit} 以上`,
    fromTo: (from, to, unit) => `${from} 到 ${to} ${unit}`,
    noTime: (name) => `${name}：没有记录到时间。`,
    most: (name, most, highest) => `${name}：在 ${most} 的时间最长，用到的最高区间是 ${highest}。`,
    empty: '这一段没有记录到动作。',
    keys: (title) => `${title}。用左右方向键逐个查看各个区间。`,
    timeInBand: { s: '各区间的秒数', min: '各区间的分钟数', h: '各区间的小时数' },
    band: (range, sliced, name, quiet) => `${range}：原始切片 ${sliced}，${name} ${quiet}。`,
  },

  days: ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'],

  sampleFailed: (status) => `样品没有加载成功（错误 ${status}）。`,

  qr: {
    tooLong: '这个计划太长，放不进二维码。请改用链接。',
    dense: '时间表越长，二维码越密。如果手机扫不出来，请复制链接，或者把测试段设长一些。',
  },

  printSteps: {
    untested: '还没有人在真正的 U1 上打印过 Hush 处理的文件。这些步骤来自 Snapmaker 的打印机软件，以及用户和 Snapmaker 员工在 Snapmaker 论坛上的说法。',
    plain: (how) => (
      <>
        <strong>准备好普通 G-code 格式的安静文件。</strong>打印机只列出普通的 <code>.gcode</code> 文件。{how}
      </>
    ),
    open: (
      <>
        <strong>在浏览器里打开打印机。</strong>用同一个家庭网络里的电脑，在地址栏输入打印机的地址，就会打开打印机自己的网页，它叫 Fluidd。
      </>
    ),
    upload: (
      <>
        <strong>在那里上传安静文件。</strong>不要从 Fluidd 开始打印。
      </>
    ),
    start: (forum: LinkTo) => (
      <>
        <strong>在打印机的触摸屏上开始打印。</strong>打印多种颜色时，这一点很重要。从触摸屏开始，打印机会把装好的耗材与工具头对应起来。从 Fluidd 开始则不会，它会直接按文件里的工具头编号打印。{forum('Snapmaker 员工在论坛上确认过')}。
      </>
    ),
    waits: (howLong) => (
      <>
        <strong>尽快按下开始，然后就可以去睡了。</strong>从你按下开始算起，打印机会停在原地等待 {howLong}，加热保持关闭，屏幕上会显示还剩多久。随时可以取消。
      </>
    ),
    timed: (
      <>
        <strong>尽量在你设定的时间开始。</strong>安静的部分是按那个开始时间安排的。如果晚了很多才开始，请让 Hush 重新处理一次文件。
      </>
    ),
  },

  engine: {
    errors: {
      'not-u1': (said) => {
        const model = said.match(/sliced for "(.+)", not for/)?.[1];
        return `${model === undefined ? '这个文件没有写明是为哪台打印机切片的。' : `这个文件是为“${model}”切片的，不是 Snapmaker U1。`}Hush 依赖 U1 的固件，换成别的打印机就只能靠猜。`;
      },
      'not-sliced': (said) => {
        const project = said.match(/^(.+) is a 3MF project/)?.[1];
        return project === undefined
          ? '这看起来不是切好的打印文件：里面没有打印机设置，也没有层。请在切片软件里把打印板导出为 G-code，再试一次。'
          : `${project} 是没有切片的 3MF 项目。请先切片，再导出为 .gcode.3mf。`;
      },
      'breaks-off': () => '这个打印文件不完整：在结束打印、关闭加热的那几行之前就断了。请重新导出，或者重新复制一次。',
      'edited-after-hush': (said) => `第 ${said.match(/^Line (\d+)/)?.[1] ?? '?'} 行带有 Hush 的记录，但内容已经对不上了。文件在 Hush 处理之后又被改过，所以无法准确还原。`,
      'already-hushed': () => '这个文件已经带有 Hush 的标记。请先还原成原始切片，再重新处理。',
      damaged: (said) => {
        for (const [pattern, how] of damaged) {
          const found = said.match(pattern);
          if (found) return `这个 3MF 文件已损坏，或者只复制了一部分：${how(found[1] ?? '')}。请从切片软件重新导出。`;
        }
        return null;
      },
      'not-started': () => '页面的计算程序没能启动。',
      unreadable: () => '页面的计算程序发来的结果无法读取。',
    },
  },

  printer: {
    untested: '还没有在打印机上测试',
    yours: '你的打印机',
    ready: 'Klipper 已就绪。',
    notReady: (state, message) => `Klipper 未就绪（${state}${message ? `：${message}` : ''}）。`,
    find: '查找我的打印机',
    findNote: '不知道地址？Hush 会询问你网络里的每个地址，大约需要 3 秒。',
    looking: '正在你的网络里查找。',
    none: (where, others) => `${where} 里没有 Snapmaker U1 回应。它开机了吗？和这台电脑在同一个网络里吗？${others ? '另外这些打印机有回应：' : ''}`,
    foundOne: (where) => `在 ${where} 里找到了。`,
    foundSome: (where) => `在 ${where} 里找到：`,
    another: '另一台使用 Klipper 的打印机',
    inUse: '使用中',
    use: '用这一台',
    useAt: (address) => `使用 ${address} 上的打印机`,
    nameFirst: '名称（如果你有几台打印机）',
    nameNext: '给这台打印机起个名称',
    nameExample: '卧室',
    keep: '记住这台打印机',
    keepNote: '它会存进你的 Hush 设置，hush status、hush on 和 hush send 也能找到它。',
    address: '打印机在你网络里的地址',
    test: '测试连接',
    addressNote: '只保存在这个浏览器里。就是你在浏览器里打开打印机时用的那个地址。',
    asking: '正在询问打印机。',
    connected: (base) => `已连接到 ${base}。`,
    macros: 'Hush 的宏已安装。',
    noMacros: 'Hush 的宏没有安装。',
    send: {
      title: '或者从这里发送',
      about: '这个页面运行在你自己的电脑上，所以可以替你把文件放到打印机上。它只上传，不会开始打印。',
      go: '发送到打印机',
      as: (name, plate) => (
        <>
          发送后的文件名是 {name}
          {plate ? '，内容是当前打印板的普通 G-code。' : '。'}
        </>
      ),
      sending: '正在发送。文件较大时可能需要几分钟。',
      sent: (path) => (
        <>
          已发送。文件在打印机上的位置是 {path}。现在请在打印机的触摸屏上开始打印，不要在 Fluidd 里开始，这样打印机才会把耗材与工具头对应起来。
        </>
      ),
    },
  },
};
