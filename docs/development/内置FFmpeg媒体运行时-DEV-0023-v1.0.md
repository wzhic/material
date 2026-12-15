# 内置FFmpeg媒体运行时-DEV-0023-v1.0

## 1. 文档信息

| 项目 | 内容 |
| --- | --- |
| 关联需求 | [单素材分析-REQ-0005-v1.0](../requirements/单素材分析-REQ-0005/单素材分析-REQ-0005-v1.0.md) |
| 关联任务 | `APP-0032` |
| 承接能力 | [确定性媒体解析-DEV-0009-v1.0](确定性媒体解析-DEV-0009-v1.0.md) 的 M01、M02、M03、M05 |
| 关联运行时 | [本地学习型媒体生产运行时-DEV-0022-v1.0](本地学习型媒体生产运行时-DEV-0022-v1.0.md) |
| 发布单元 | macOS arm64 / x64、Windows x64 分别构建；共享 manifest、解析器和打包合同 |

## 2. 目标、范围和非范围

本工作包把 FFmpeg 与 ffprobe 作为受校验的客户端资源发行，让视频探测、抽帧、镜头候选和音频提取不依赖用户安装 Homebrew、系统 PATH 或其他外部工具。发行包同时携带对应的 FFmpeg 官方源代码归档、LGPL 2.1 文本、构建参数、修改记录、第三方声明和逐文件 SHA-256 清单。

范围包括 macOS arm64 的真实 LGPL 构建与联合 Electron package，以及 macOS x64、Windows x64 的目标合同和自动化测试。V1 不包含 GPL / nonfree 编码器、网络协议、GPU 加速、后台下载、运行时更新 UI、签名公证、Windows 真机二进制构建或最终发布；这些平台与发布动作必须在各自环境单独验证。

## 3. 架构与数据流

```mermaid
flowchart LR
    SRC[FFmpeg 官方源码和 hash] --> BUILD[目标平台 LGPL 构建]
    BUILD --> ASSEMBLE[assemble-ffmpeg-runtime]
    NOTICE[许可证、构建参数、changes] --> ASSEMBLE
    ASSEMBLE --> MANIFEST[逐文件 SHA-256 manifest]
    MANIFEST --> FORGE[Electron 目标平台 package]
    FORGE --> VERIFY[主进程完整性校验]
    VERIFY -->|通过| TOOLS[M01 / M02 / M03 / M05]
    VERIFY -->|失败| UNAVAILABLE[媒体工具不可用]
    TOOLS --> TEMP[受控临时帧与 WAV]
```

运行时只由主进程解析。Renderer 不接收 ffmpeg 路径、命令或构建目录；媒体工具仍通过既有 Adapter 和 Tool Broker 使用参数数组、`shell: false`、超时、取消和临时目录边界。

## 4. 组件、许可证与构建基线

`apps/desktop/runtime/ffmpeg-runtime-components.json` 固定当前组件为 FFmpeg 9.0.1，来源为 `https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz`，源归档 SHA-256 为 `cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635`，许可证声明为 `LGPL-2.1-or-later`。

正式构建必须至少包含 `--disable-gpl`、`--disable-nonfree`、`--disable-network` 与 `--disable-autodetect`，并拒绝 `--enable-gpl` 或 `--enable-nonfree`。当前 macOS arm64 构建只显式启用系统 zlib；二进制通过 `otool -L` 只依赖 macOS 系统库、系统框架和 `/usr/lib/libz.1.dylib`，不引用 Homebrew 或构建机私有路径。

依据 [FFmpeg 官方法律说明](https://ffmpeg.org/legal.html)，采用默认 LGPL 路径仍需提供相应许可证、准确构建参数、对应源码和修改内容。`changes.diff` 可以为空，但必须作为受 hash 保护的普通文件明确表明当前没有源代码修改；不能用空白声明代替实际源归档。

## 5. Bundle 与完整性合同

组装输出目录固定名为 `ffmpeg-runtime`，根部包含 `ffmpeg-runtime-manifest.json` 与 `THIRD_PARTY_NOTICES.json`。受保护文件至少包括：

- 目标平台 `ffmpeg` 与 `ffprobe` 可执行文件；
- `COPYING.LGPLv2.1`、`BUILD-CONFIGURATION.txt` 与 `changes.diff`；
- 与版本相符的官方源码归档；
- 第三方组件名称、版本、许可证、来源和源归档 hash。

manifest 拒绝未知字段、未知 schema、错误平台或架构、绝对路径、反斜线、空路径段、`.` / `..`、重复项、缺少或额外文件、符号链接、特殊文件、字节数变化、SHA-256 变化和 POSIX 执行权限缺失。源码归档自身的 hash 必须等于组件声明中的官方源 hash，而不是只验证 manifest 内部自洽。

## 6. 组装与联合打包

1. 从固定官方地址获取源码并校验发布 hash，在目标平台用记录的参数构建 `ffmpeg` 和 `ffprobe`。
2. 创建不进入 Git 的 build spec，填写目标、bundle 版本、组件信息以及二进制、源码、许可证、构建参数和 changes 的绝对输入路径。
3. 执行 `npm --prefix apps/desktop run runtime:assemble-ffmpeg -- --spec <spec> --output <目录>/ffmpeg-runtime`。组装器先探测两个二进制的版本、构建参数和 LGPL 文本，再写同级临时目录并原子改名；目标已存在时失败，不覆盖旧 bundle。
4. 生产 package 同时设置 `MATERIAL_REQUIRE_FFMPEG_RUNTIME=1` 与 `MATERIAL_FFMPEG_RUNTIME_BUNDLE=<绝对的 ffmpeg-runtime 目录>`。与学习型媒体能力联合发行时，再提供 `MATERIAL_REQUIRE_LEARNED_RUNTIME=1` 和对应 `learned-runtime` 输入。
5. Forge 在目标感知的 `prePackage` 阶段用生产 verifier 检查 bundle，只有目标、文件集和 hash 全部通过才作为 `extraResource` 注入应用。

以上环境变量只属于构建环境，不是客户端运行配置。Git 只保存代码、锁、基线和文档，不提交约 54 MiB 的 FFmpeg bundle、约 2.7 GiB 的学习型 bundle 或模型权重。

## 7. 应用解析规则

打包应用只尝试读取 `process.resourcesPath/ffmpeg-runtime`，并忽略 `MATERIAL_FFMPEG_RUNTIME_ROOT`、单项路径覆盖和系统 PATH。bundle 缺失或校验失败时，M01 / M02 / M03 / M05 返回能力不可用；不得寻找用户机器上的另一个 ffmpeg，也不得静默降级到来源不明的系统二进制。

开发模式可显式使用 `MATERIAL_FFMPEG_RUNTIME_ROOT` 验证完整 bundle，也可继续使用 `MATERIAL_FFMPEG_PATH`、`MATERIAL_FFPROBE_PATH` 或开发者 PATH。显式 bundle 无效时同样失败关闭，不回退到其他来源。每次真正解析运行时前重新校验 bundle，防止应用启动后文件被替换。

## 8. 安全、隐私与资源边界

- FFmpeg 构建关闭网络协议；运行时只读取用户已授权的本地素材并写 Tool Broker 分配的隔离临时目录。
- 组件来源、构建参数和 hash 可审计，但本地绝对路径、媒体文件名、帧、WAV 和识别原文不进入报告、导出、任务记录或普通日志。
- ffmpeg / ffprobe 的路径由主进程可信配置生成，调用方不能传 shell、命令名、输出绝对路径或任意环境变量。
- 源码和许可证随二进制放在应用资源内，不因 Electron asar 或安装目录变化而丢失；任何单文件替换都会破坏 manifest 并使能力失败关闭。

## 9. 状态、失败和恢复

```mermaid
stateDiagram-v2
    [*] --> BundleCheck
    BundleCheck --> Unavailable: 缺失 / 目标不符 / 完整性失败
    BundleCheck --> Ready: 全部文件通过
    Ready --> Running: 工具显式调用
    Running --> Failed: 解码 / 超时 / 输出失败
    Running --> Cancelled: 上层取消
    Running --> Succeeded
    Unavailable --> BundleCheck: 重新安装完整同平台客户端后重启
    Failed --> Ready: 使用固定样例修复并重新开始调用
    Cancelled --> Ready
    Succeeded --> Ready
```

运行时损坏时不能在已安装应用中手工替换一个二进制或修改 manifest。恢复方式是退出应用，安装上一份或新一份完整、同平台、已验证的客户端，再用固定无隐私样例做健康检查。失败不会修改产品库、分析记录、模型凭据或已确认报告。

## 10. 验证证据

| 验证面 | 当前证据 | 结论 |
| --- | --- | --- |
| 组装器与 verifier | 组件、源码 hash、LGPL、构建参数、完整文件集、篡改、链接、错误目标和 package 注入测试 | 18 项专用测试通过 |
| macOS arm64 二进制 | FFmpeg / ffprobe 9.0.1 原生 arm64；`otool -L` 无非系统路径 | 通过 |
| 真实媒体冒烟 | 生成 MPEG-4 + AAC MP4，ffprobe 识别双轨，提取 16kHz 单声道 PCM WAV，并导出 PNG 帧 | 通过 |
| 联合客户端 package | 同时注入 `ffmpeg-runtime` 和 `learned-runtime` | `.app` 约 3.5 GiB，package 通过 |
| Windows / macOS x64 | 共享 manifest、配置隔离和 Forge 目标合同 | 仅合同验证，尚未真机构建或安装 |

当前体积是工程实测，不是已确认产品目标。若需要降低约 3.5 GiB 的客户端体积，应单独评估模型裁剪、替代引擎、能力拆包或受控下载，不能从 manifest 中静默删除文件。

## 11. 兼容、升级与回退

FFmpeg 版本、构建参数、源归档、目标架构或 manifest schema 变化时生成新 bundle 版本并重新执行全部固定样例。媒体工具输出 schema 不因运行时升级而自动改变；已经确认的报告保留原工具与运行时版本，不追溯重算。

回退使用上一份完整、同目标、已签名并验证的应用单元，不能只复制旧 ffmpeg / ffprobe。运行时没有 SQLite schema，也不保存素材，因此代码或 bundle 回退不迁移产品库和分析记录。具体排障见 [内置FFmpeg媒体运行时-TRB-0020-v1.0](../troubleshooting/内置FFmpeg媒体运行时-TRB-0020-v1.0.md)。

## 12. 假设、未决与后续

当前假设是客户端直接携带约 54 MiB 的 FFmpeg 运行时可接受，且 V1 所需容器、解码器、滤镜和 PCM / PNG 输出均由该 LGPL 构建提供。未决事项不阻断 macOS arm64 验证，但在相应发布前必须补齐 macOS x64、Windows x64 构建、签名、安装、长路径与实际素材测试，以及发行源 hash 的签名验证流程。

后续如需 H.264 编码、硬件加速、额外外部库或网络协议，必须先做许可证、安全、体积和平台评估并生成新的组件基线；不得在当前 bundle 中直接打开 GPL / nonfree 选项。
