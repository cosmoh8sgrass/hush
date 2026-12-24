import { PATHS } from '../lib/route';
import follow from '../pages/home/product/follow-zh.webp';
import resultPhone from '../pages/home/product/result-phone-zh.webp';
import result from '../pages/home/product/result-zh.webp';
import { pair, steps, type LinkTo, type Texts } from './en';
import { zh as format } from './formats/zh';

/** The zero-width spaces in the headings are where they may break: a browser does not know Chinese words. */
export const zh: Texts = {
  number: format.number,
  duration: format.duration,
  percent: format.percent,

  titles: {
    [PATHS.home]: 'Hush：Snapmaker U1 的夜间模式',
    [PATHS.quiet]: '处理文件 · Hush',
    [PATHS.follow]: '你的打印 · Hush',
    [PATHS.test]: '测试打印 · Hush',
  },
  skip: '跳到正文',

  header: {
    main: '主菜单',
    how: '工作原理',
    proof: '验证',
    meter: '噪音测量',
    printer: '装到打印机',
    test: '测试打印',
    quiet: '处理文件',
    toLight: '切换到浅色',
    toDark: '切换到深色',
    light: '浅色',
    dark: '深色',
    openMenu: '打开菜单',
    closeMenu: '关闭菜单',
    language: '语言',
  },

  footer: {
    about: 'Snapmaker U1 的夜间模式。自由软件，采用 GPL-3.0-or-later 许可证。',
    use: '使用',
    read: '了解',
    source: '源代码',
    check: '自己验证',
    compare: '其他静音办法',
    twoFiles: '比较两个文件',
    help: '遇到问题时',
    documents: '文档',
    downloads: '下载',
    problem: '反馈问题',
    privacy: '没有统计，没有 Cookie，不上传文件。',
    hosted: '本页面只连接本站。',
    local: '这一份在你家里运行，只连接运行它的那台电脑和你填写的打印机地址。',
    marks: '本项目与 Snapmaker（快造）没有关联。Snapmaker 和 U1 是其所有者的商标。',
  },

  sliced: '原始切片',

  hero: {
    title: <>Snapmaker&nbsp;U1 的夜间模式</>,
    lede: 'Hush 改写切好的文件，让打印机在你睡觉时动作放轻。要多花多少时间，打印之前就能看到。',
    quiet: '处理文件',
    measure: '有 U1？来测一测',
    english: '本页、“处理文件”和“测试打印”有中文版。标有“EN”的页面是英文的。',
    show: '查看各档位下的打印',
    travel: '空驶速度上限',
    takes: '打印时间',
    note: '每座山是一个真实四色模型的一层，山有多高，工具头在那里计划跑得就有多快。',
  },

  replay: {
    title: '走同样的路，\u200b只是不再赶',
    lede: '左边是原始切片，右边是 Night 档，两边走的路径完全一样。选一边，听听它的电机。',
    failed: '回放没有加载成功。',
    player: {
      sliced: '原始切片',
      finished: '完成',
      motor: '电机',
      path: (side, seconds, speed) => `${side}：走完这段路径用 ${seconds} 秒，最高 ${speed} mm/s。`,
      hear: '听电机的声音',
      off: '关',
      play: '播放',
      pause: '暂停',
      position: '播放位置（秒）',
      travel: '细线：空驶',
      notRecorded: '这不是录音。',
      tenths: (value) => format.decimal(value, 1),
      note: '声音是按计划中的电机步进算出来的，两边音量相同。音高和节奏与计划一致，音量不代表真实响度。',
    },
    caption: (least, most, whole) => `四色打印中的十六秒，包含一次换工具头，按真实速度播放。两边的动作完全相同。整个打印原本 ${whole}，Night 档多用 ${least}到 ${most}，取决于喷嘴加热的快慢。`,
  },

  hours: {
    title: '只在\u200b需要安静的\u200b时段\u200b放慢',
    lede: '落在安静时段里的层轻声打印，其余的层和切片时一模一样。',
    quietHours: '安静时段',
    starts: '开始打印',
    takes: '原始时长',
    level: '安静时段的档位',
    answer: (from, to, done, later) => (
      <>
        {from} 到 {to} 保持安静，{done} 打完，比原始切片{later}。
      </>
    ),
    later: (time) => `晚 ${time}`,
    nothing: (done) => `${done} 就打完了，还没到安静时段，什么都不用放慢。`,
    note: (adds, level) => `这只是示意：按本项目单色样品在 ${level} 档多花的 ${adds} 计算。处理你自己的文件时，Hush 会规划每一个动作，给出真实的切换时间。`,
  },

  pictures: { result, resultPhone, follow },

  result: {
    title: '还没开始，\u200b就知道\u200b几点打完',
    lede: '把文件拖到页面上，每个档位几点打完一目了然。Hush 还会数出剩下多少次“顿挫”，也就是会通过桌子传出去的急起急停。',
    picture: '一个样品的结果页面：21:49 起安静，22:41 打完，比原始切片晚 8 分钟，10,916 次顿挫降为零。下方是各档位在同一条时间轴上的对比。',
    more: '用样品试一试',
  },

  printer: {
    title: '也可以\u200b在打印机上\u200b设一次',
    lede: '把夜间时段交给 U1。从 22:00 起，不管打印什么、用哪个切片软件，它都会收着跑，到了早上再恢复。不用处理任何文件。',
    picture: '打印过程中的打印机页面（英文）：安静模式开到 07:00，最高速度 200 mm/s（文件要求 500），加速度 2,500 mm/s²（文件要求 10,000）。',
    caption: '这是 hush ui 的页面，连接的是在电脑上运行的 Snapmaker 固件。还没有人在真正的 U1 上试过。',
    more: '它会在打印机上放什么',
  },

  phone: {
    title: '躺在床上\u200b也能看着它',
    follow: {
      title: '跟着打印走',
      text: '扫一下二维码，手机就会倒计时：离下一次变化还有多久，几点打完。它按计划计算，不需要连接打印机。',
      picture: '手机画面：一直安静到打完。还剩 37 分钟，22:41 打完。',
    },
    log: {
      title: '昨晚吵不吵？',
      text: '把手机放在床边，早上它会告诉你什么时候最响，当时正在打印哪一层。只记录声级，从不保存声音。',
      picture: '手机上的一夜记录（英文）：22:24 最响，一张逐分钟的图，以及当时打印机在做什么。',
      caption: '图中的录音数据是模拟的。',
    },
    more: '打开噪音测量',
  },

  terminal: {
    title: '每次导出，\u200b自动处理',
    lede: '告诉 Hush 切片软件把文件导出到哪个文件夹，每个新文件都会得到一份安静的副本。用 Chrome 或 Edge 打开网页也能做到。OrcaSlicer 还可以让打印任务先经过 Hush 再发给打印机。',
    label: '命令的输出',
    more: '命令行工具，支持 Windows、macOS 和 Linux',
  },

  rest: {
    title: '还有这些，需要时再用',
    presets: pair('安静预设', '用于 Snapmaker Orca 和 OrcaSlicer，来自自带的预设，也可以由你自己的预设生成。'),
    own: pair('自定限制', '不用档位，自己定速度、加速度和每个风扇。'),
    time: pair('按时打完', '档位只放宽到刚好能按时完成的程度。'),
    start: pair('几点开始好', '未来一天逐小时列出，每个开始时间几点打完、有多少次顿挫。有几个文件要打时，还会告诉你先打哪个。'),
    undo: pair('撤销', '安静文件可以还原成原来的切片文件，一个字节都不差。'),
    home: pair('智能家居', '用手机上的一个按钮或 Home Assistant 切换安静模式。'),
    share: pair('留下结果', '存成图片或文字，或者放进日历。'),
    offline: pair('不联网也能用', '打开过一次或安装之后，断网也能用。'),
  },

  changes: {
    title: '放慢的是\u200b你听得见的，\u200b零件不变',
    lede: 'Night 档与自带预设的对比。零件的形状、挤出量和温度从不改动。',
    travel: { title: '高速移动', heard: '电机和皮带的啸叫', what: '空驶速度' },
    accel: { title: '急起急停', heard: '机架被猛推一下', what: '加速度' },
    bed: { title: 'Z 抬升', heard: '每次抬升都“咚”一声', what: '热床加速度' },
    dock: { title: '换工具头', heard: '停靠处“咔”的一声', what: '停靠速度' },
    fromTo: (what, from, to) => `${what}从 ${from} 降到 ${to}`,
    from: (what, from) => `${what}，原为 ${from}`,
    more: '查看每条规则和对应的固件命令',
  },

  evidence: {
    title: '用 Snapmaker \u200b自己的固件代码，\u200b逐个动作\u200b检查过',
    lede: '每个方块是一个安静文件，由 U1 的固件在电脑上规划。固件全部接受，安静的层里没有一个动作超过文件能设定的限制。电脑检查不了的，是声音。',
    picture: (accepted, runs) => `${runs} 次运行中有 ${accepted} 次被接受`,
    accepted: (accepted, runs) => (
      <>
        {accepted} <span>/ {runs}</span>
      </>
    ),
    acceptedWhat: (files) => `个安静文件被固件接受，来自 ${files} 个切片文件、三个档位`,
    moves: '个安静层里的动作，逐一与档位的限制比较',
    over: '个动作超过文件能设定的限制',
    more: '在这个浏览器里自己验证',
  },

  chooser: {
    title: '哪种方式\u200b适合我？',
    lede: 'Hush 可以在这个网站上、你的电脑上、切片软件里或打印机上工作。回答两三个问题，就知道该用哪一种。',
    often: { ask: '想让什么变安静？', once: '就这一个打印', nights: '每个夜间的打印', always: '所有打印，不分昼夜' },
    onPrinter: {
      ask: '可以在打印机上放一个文件吗？',
      hint: '一个小小的宏文件。需要打开 Advanced Mode，不需要 root，一条命令就能移除。',
      yes: '可以',
      no: '不行，别动打印机',
    },
    slicer: { ask: '你用哪个切片软件？', other: '其他' },
    command: '要输入的命令',
    copying: { copy: '复制', copied: '已复制', blocked: '浏览器不允许复制' },
    download: '下载命令行工具',
    ways: {
      page: {
        title: '在这个网站上处理文件',
        steps: steps('照常切片，把打印板导出为 G-code。', '把文件拖到页面上，选一个档位，需要的话再设安静时段。', '在 Fluidd 里上传安静文件，然后在触摸屏上开始打印。'),
        note: '什么都不用安装，文件也不会离开浏览器。',
        go: '处理文件',
      },
      printer: {
        title: '把时段设在打印机里',
        steps: steps('在触摸屏上打开 Advanced Mode（Settings，Maintenance）。', '输入一次下面的命令，换成你自己的时段，以及你打开 Fluidd 时用的地址。', '照常打印，用什么切片软件都行，打印机自己看时间。'),
        note: '第一次设置会重启打印机的固件。已用 Snapmaker 的固件在电脑上测试过，还没有在真正的 U1 上测试。',
        go: '看看它做了什么',
      },
      watch: {
        title: '让 Hush 盯着一个文件夹',
        steps: steps('为切片文件选一个文件夹。', '让命令行工具盯着它。在 Chrome 或 Edge 里，本站的“盯着一个文件夹”也能做到。', '照常导出到那里，打印文件名以 _hush 结尾的那一份。'),
        note: '安静时段从导出的那一刻算起，所以导出后请尽快开始打印。',
        go: '在浏览器里选文件夹',
      },
      relay: {
        title: '发往打印机的路上停一站',
        steps: steps(
          '在电脑上启动中转，地址就是你打开 Fluidd 时用的那个。',
          '在 OrcaSlicer 里打开打印机的连接设置：Host Type 选“Octo/Klipper”，Hostname 填 http://127.0.0.1:4875。',
          '照常发送打印，到打印机时已经是安静的了。',
        ),
        note: '已用 OrcaSlicer 的请求和 Snapmaker 的固件在电脑上测试过，还没有用 OrcaSlicer 软件本身和真正的打印机测试。',
        go: '下载命令行工具',
      },
      presets: {
        title: '切片软件里的安静预设',
        steps: steps('下载 Night 预设，ZIP 不用解压。', '在 Snapmaker Orca 里：文件，导入，导入预设（英文界面：File, Import, Import Configs）。', '在“工艺”里选你常用预设的安静版，例如“Hush Night 0.20mm Standard”。'),
        note: '预设只能放慢工具头。热床的“咚”声和换工具头的声音还在，安静文件连这些也会放轻。',
        go: '下载预设',
      },
    },
  },

  measure: {
    title: '还没有人\u200b测过，\u200b你可以是\u200b第一个',
    text: '代码不会发出声音，所以本站没有分贝数。如果你有 U1，请打印现成的测试件。它会自动在普通和 Night 之间切换，由手机听出差别。',
    needs: (grams) => `点一下屏幕，${grams} 克 PLA，大约半小时。`,
    get: '获取测试件',
    picture: '手机上的噪音测量正在听测试打印（英文），只有一个按钮：第一层开始了。',
  },

  questions: {
    title: '常见问题',
    list: {
      quieter: {
        question: '能安静多少？',
        answer: (how: LinkTo, test: LinkTo) => (
          <>
            还不知道，所以本站不给数字。让电机啸叫、机架抖动的是速度和加速度，Hush 降低的正是这些，{how('工作原理')}一页解释了为什么这样应该更安静。用{test('测试打印')}
            和一部手机，就能测出你的打印机在你的房间里的结果。
          </>
        ),
      },
      longer: {
        question: '打印时间会长多少？',
        answer: (evening, night, silent) =>
          `在本项目的两个样品上，从头到尾都安静的打印，Evening 档多用 ${evening}，Night 档 ${night}，Silent 档 ${silent}。如果设了安静时段，只有时段内的层会放慢。你自己的文件要多久，打印前就能看到。`,
        range: (from, to) => `${from} 到 ${to}`,
      },
      slider: {
        question: '直接把打印速度调低不行吗？',
        answer: (longer, left, compare: LinkTo) => (
          <>
            可以。打印已经开始时，这是最快的办法。但加速度不会跟着降：速度调到一半，单色样品要多打 {longer}，猛起猛停还剩 {left}。{compare('各种办法放在一起看')}。
          </>
        ),
      },
      printer: {
        question: '打印机上需要改什么吗？',
        answer: (printer: LinkTo) => <>不需要。Hush 改写切片文件，用的都是 U1 原厂固件本来就有的命令。如果你更想一次设好，{printer('打印机也可以自己按夜间时段运行')}。</>,
      },
      compensation: {
        question: '固件 2.2.0 有 Motor Vibration Compensation（电机振动补偿），还需要 Hush 吗？',
        answer: (printer: LinkTo) => (
          <>
            两个一起用。Snapmaker 的功能修正电机的步进，校准之前是关着的。Hush 让电机慢下来，也让起步、停止、拐角、热床和换工具头变轻。在 Night 档，打印速度也不会超出校准所测试的范围。
            {printer('怎样打开它')}。
          </>
        ),
      },
      uploaded: {
        question: '我的文件会被上传吗？',
        answer: '不会。文件在你的浏览器里读取和改写。网站后面没有能接收文件的程序，它的安全策略也会让浏览器拦下通往其他地址的连接。',
      },
      look: {
        question: '打出来的零件会不一样吗？',
        answer: '形状、挤出量和温度与切片时完全相同。放慢的外墙挨着没放慢的外墙，光泽上可能看得出差别，所以设了安静时段时，外墙会保持原来的速度，除非你关掉这一项。',
      },
      real: {
        question: '在真正的 U1 上跑过吗？',
        answer: (accepted, runs) =>
          `还没有。${runs} 个安静文件中有 ${accepted} 个被 Snapmaker 自己的固件代码在电脑上接受，但还没有人真正打印过。和任何新文件一样，前几层请守在打印机旁边。`,
      },
      cost: {
        question: '要多少钱？',
        answer: (source: LinkTo) => <>免费。Hush 是 GPL 许可的自由软件，{source('源代码在 GitHub 上')}，还有适用于 Windows、macOS 和 Linux 的命令行版本。</>,
      },
    },
  },

  morning: { title: '一觉醒来，\u200b已经打完了' },
};
