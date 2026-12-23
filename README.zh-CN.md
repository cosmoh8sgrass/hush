# Hush：Snapmaker U1 的夜间模式

[English](README.md) · [Deutsch](README.de.md) · **简体中文**

[![Snapmaker U1 的夜间模式。山峰由一次打印的计划速度画成：左边是原始切片，500 mm/s，山很高；右边是 Night 档，200 mm/s，山很低。](docs/images/cover.png)](https://u1-hush.cosmocodm2518.workers.dev/#/?lang=zh)

**Hush 改写切好的文件，让 U1 在你睡觉时动作放轻。** 可以整个打印都安静，也可以只让落在安静时段里的那些层安静。要多花多少时间，打印之前就能看到。用的是原厂固件，打印机上什么都不用装。

### [在浏览器里试试](https://u1-hush.cosmocodm2518.workers.dev/#/?lang=zh) · [哪种用法适合我？](https://u1-hush.cosmocodm2518.workers.dev/#/?lang=zh&ways)

手边没有文件，可以用网页自带的样品。你自己的文件不会离开浏览器。首页、“处理文件”、“跟着打印走”和“测试打印”有中文版，其他页面和详细文档是英文的。

![同一个四色打印的同一段动作，原始切片和 Night 档并排，实时播放](docs/media/replay.gif)

*四色打印中的十六秒，包含一次换头，实时播放。两边的动作完全一样，左边 500 mm/s，右边 200 mm/s。*

> **你有 U1 吗？** 到底能安静多少，还没有人测过，所以这里不写分贝数。请打印[现成的测试件](https://u1-hush.cosmocodm2518.workers.dev/#/test)：8 克 PLA，28 分钟，在手机上点一下就行。

## 为什么做这个

用户反映 U1 声音大：空驶速度 500 mm/s，每次 Z 抬升热床都会“咚”一声，每次换头在停靠位都会“咔”一声，再加上风扇。触摸屏上没有静音模式，Snapmaker Orca 自带的 18 个 U1 工艺预设也全都是全速空驶。

手动调慢管不住。切片文件每换一种线型就会重新设定加速度，我们的四色样品里一共设了 2,024 次。Hush 改的正是这些行。

## 你会得到什么

| | 原始切片 | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| 空驶速度，mm/s | 500 | 300 | 200 | 120 |
| 起停时最大的冲力，原始为 1 | 1 | 0.5 | 0.25 | 0.12 |
| 电机的音高，kHz | 2.5–3.5 | 1.5–2.1 | 1.0–1.4 | 0.60–0.85 |
| 四色打印中的猛起猛停次数 | 16,093 | 209 | 60 | 60 |
| 这个打印的用时 | 1 小时 16 分 | +4.8 % | +14 % | +35 % |

- **安静时段。** 比如只放慢 22:00 到 07:00 之间的层，其余的层和原始切片完全一样。
- **限时完成。** 告诉 Hush 几点前要打完，它只把限制放宽到刚好赶得上。
- **不只是打印头。** 热床、换头动作和两个风扇也会安静下来。
- **什么都不会丢。** 形状、挤出量和温度都不变，`hush undo` 可以把文件逐字节还原。

![网页里的一个四色打印（英文界面）：什么时候开始安静，什么时候打完，下面是各档位在同一条时间轴上的样子](docs/images/result.png)

## 怎么开始

**现在就打一个：**

1. 照常切片，把这一盘导出为 G-code，`.gcode` 或 `.gcode.3mf` 都可以。
2. 把文件拖到[这个页面](https://u1-hush.cosmocodm2518.workers.dev/#/quiet)，选一个档位，需要的话再填上安静时段。
3. 在 Fluidd 里上传改好的文件，然后**在触摸屏上开始打印**。从 Fluidd 直接开始多色打印时，U1 不会自动把耗材对应到打印头。这是 U1 本身的限制，和 Hush 无关。

**每天晚上都安静，不管打什么：** 打印机可以自己看时间。需要先在触摸屏上打开 Advanced Mode（Settings，Maintenance），不需要 root。下载[命令行工具](https://github.com/cosmoh8sgrass/u1-hush/releases)，输入一次：

```
hush night 22:00-07:00 --printer 192.168.1.42
```

把 `192.168.1.42` 换成你打开 Fluidd 用的地址。想撤掉就用 `hush night remove --printer …`，全部恢复原样。

**从头到尾一直安静：** 把[安静预设](presets/README.md)导入 Snapmaker Orca 或 OrcaSlicer（File，Import，Import Configs），用它切片。

**自动处理切片软件导出的文件夹：** `hush watch prints --quiet-hours 22:00-07:00`

如果中途取消了安静打印，下一次打印前请重启打印机。否则它会保留安静模式的限制，下一次会变慢，但不会有危险。

## 可信吗？

这个项目里还没有人拥有 U1。所有结果都是用 **Snapmaker 自己的固件代码**（1.6.0 到 2.2.0 共四个版本）在电脑上验证的。它能说明打印机的固件接受什么、每一步动作怎样规划，但说明不了听起来怎么样。

| | |
|---|---|
| 固件接受改写后的文件 | 样品 54 次全部通过，更大的一组 504 次全部通过 |
| 安静的层里超出限制的动作 | 1,362,546 个动作中有 0 个。原始切片中有 1,201,961 个超出 |
| 预测时间和固件规划的时间 | 92 分钟的打印，最多相差 0.34 秒 |
| `undo` 还原原始文件 | 逐字节一致，54 次全部通过 |

**还没有测试过的：** 在真正的 U1 上打印，所以也没有任何音量数据；上传到真正的打印机；在真正的手机上使用噪音计；触摸屏上显示的剩余时间。

[在浏览器里自己验证](https://u1-hush.cosmocodm2518.workers.dev/#/proof)（英文）。

## Hush 做不到的事

- **热端、主板和电源的风扇**，打印文件管不到。模型冷却风扇 Hush 不动，因为冷却变弱会影响打印质量。
- **打印头落进停靠位时有多猛**，写在打印机的配置里。打开 Advanced Mode 后，[一个可选的配置文件](firmware/README.md#softer-tool-changes-optional)可以把这个加速度减半。
- **加热、归零、热床调平和第一次冲刷**，始终按原厂的方式进行。

有时候别的办法更合适。[这里把各种办法放在一起比较](https://u1-hush.cosmocodm2518.workers.dev/#/compare)（英文），包括 Hush 不如它们的地方。

## 更多文档（英文）

[使用指南](docs/GUIDE.md) · [遇到问题时](docs/HELP.md) · [为什么慢下来会更安静](docs/WHY-QUIETER.md) · [切片时就更安静](docs/SLICE-QUIETER.md) · [智能家居](docs/SMART-HOME.md) · [内部结构](docs/ARCHITECTURE.md)

有问题或测量结果，可以[在 GitHub 上](https://github.com/cosmoh8sgrass/u1-hush/issues/new/choose)用中文写。

Hush 与 Snapmaker 没有隶属关系。Snapmaker 和 U1 是其所有者的商标。自由软件，许可证为 GPL-3.0-or-later，见 [LICENSE](LICENSE)。
