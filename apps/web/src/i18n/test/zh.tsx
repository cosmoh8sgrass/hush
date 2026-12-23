import type { TestTexts } from './en';

export const zh: TestTexts = {
  title: '有 U1？来测一测。',
  lede: 'Hush 能让真正的 U1 安静多少，还没有人测过。这些测试件会自动在普通和安静之间切换，你的手机能听出差别。需要一部手机、少量 PLA 和一个安静的房间。',

  pick: '选一个测试件',
  prints: {
    one: { title: '单色', answers: 'Night 档能安静多少？', needs: (grams) => `工具头 1 装 ${grams} 克 PLA` },
    four: { title: '四色，会换工具头', answers: '算上换工具头，Night 档能安静多少？', needs: (grams) => `四个工具头一共 ${grams} 克 PLA` },
    levels: { title: '三个档位都测', answers: 'Evening 够不够，还是要用 Night 或 Silent？', needs: (grams) => `工具头 1 装 ${grams} 克 PLA` },
  },
  about: (duration) => `大约 ${duration}，包括加热`,
  failed: '测试件没有生成。',

  file: {
    title: '把文件传到打印机',
    download: '下载测试件',
    making: '正在生成文件',
    text: '用 Snapmaker Orca 自带的 U1 预设切片：0.4 mm 喷嘴，PLA，纹理 PEI 热床。在浏览器里打开打印机的地址（Fluidd），把文件上传到那里。先不要开始打印。',
  },
  meter: {
    title: '在手机上打开噪音测量',
    scan: (blocks) =>
      `扫一下二维码。里面带着这个打印的时间表${blocks === null ? '' : `，共 ${blocks} 段`}，这样噪音测量就知道什么时候是安静的。把手机放在离打印机约 1 米的地方，不要放在同一张桌子上，然后按屏幕上的步骤做。噪音测量页面是英文的。`,
    here: (link) => <>如果你正在手机上看本页，可以{link('直接打开噪音测量')}。</>,
    code: '二维码，为这个测试件打开噪音测量',
  },
  start: {
    title: '在触摸屏上开始打印',
    text: '打印机会先加热，再沿打印板前边画一条直线。等它移开、开始打第一层时，在手机上点一下。之后房间里不要有动静，直到打印结束。',
    colours: (forum) => <>请在触摸屏上开始，不要从 Fluidd 开始，这样打印机才会{forum('对应好你的耗材')}。</>,
  },
  post: {
    title: '把结果告诉我们',
    difference: '噪音测量会显示安静比普通低多少 dB 以及误差范围，或者告诉你听不出明显差别。',
    levels: '噪音测量会显示每个档位能降低多少以及误差范围，并告诉你哪个档位就够了。',
    how: (form) => (
      <>
        每个结果都有帮助。点 <strong lang="en">Copy result</strong>（复制结果），粘贴到 {form('GitHub 上的结果表单')}里。声音不会离开手机。
      </>
    ),
  },
  before: {
    title: '打印之前',
    text: 'Snapmaker 自己的固件在电脑上接受了这个文件，但还没有人在真正的 U1 上打印过它。和任何新文件一样，打前几层时请待在打印机旁边。如果中途停止，请先重启打印机再打下一个：重启之前，安静的限制会一直有效。',
  },
  own: (quiet) => <>想用自己本来就要打的模型？在{quiet('处理文件')}里打开 A/B 测试。它需要至少 40 层，打印时间约 20 分钟以上。</>,
};
