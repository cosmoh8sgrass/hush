import type { FollowTexts } from './en';

export const zh: FollowTexts = {
  title: '跟着打印走',
  lede: (quiet) => <>先处理一个文件，再点“在手机上跟着看”，扫一下二维码。{quiet('处理文件')}</>,

  done: (clock) => `${clock} 已打完。`,
  notStarted: '还没有开始。',
  quietToTheEnd: '一直安静到打完。',
  quietUntil: (clock) => `安静到 ${clock}。`,
  fullToTheEnd: '全速打到最后。',
  fullUntil: (clock, level) => `全速到 ${clock}，然后换成 ${level}。`,

  waiting: (name) => `${name ?? '你的打印件'}应该已经在等你了。`,
  planned: (start, done) => `计划 ${start} 开始，${done} 打完。`,
  left: (duration, done) => `还剩 ${duration}，${done} 打完。`,

  tonight: '今晚',
  print: '打印',
  yours: '你的打印件',
  now: '现在',
  states: { done: '已打完', before: '等待开始', full: '全速' },
  fullAgain: '恢复全速',
  begins: (level) => `${level} 开始`,
  in: (duration) => `${duration}后`,

  right: '时间对得上吗？',
  heating: '加热时间会比计划多几分钟或少几分钟。第一层开始时点一下，之后这里的时间每小时只差几秒。',
  firstLayer: '第一层现在开始',
  startedAt: '或者填写开始时间',
  awake: '保持屏幕常亮',
  offline: '本页按你的文件的计划计时，没有连接打印机，也不会把打印的任何信息发送出去。',
};
