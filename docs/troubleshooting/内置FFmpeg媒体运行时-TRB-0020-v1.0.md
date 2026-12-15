# 内置FFmpeg媒体运行时-TRB-0020-v1.0

## 1. 适用范围与禁止操作

本文用于排查随客户端发行的 FFmpeg / ffprobe 运行时、M01 探测、M02 抽帧、M03 镜头候选和 M05 音频提取。能力与证据问题参照[确定性媒体解析-TRB-0006-v1.0](确定性媒体解析-TRB-0006-v1.0.md)，构建合同见[内置FFmpeg媒体运行时-DEV-0023-v1.0](../development/内置FFmpeg媒体运行时-DEV-0023-v1.0.md)。

排障不得修改成品 manifest 或 hash、只替换 ffmpeg / ffprobe、回退系统 PATH、从未知来源下载二进制、打开 GPL / nonfree、把素材上传外部服务、记录素材绝对路径或媒体内容、关闭完整性检查，或用空结果掩盖能力不可用。

## 2. 常见现象、判断与恢复

| 现象 | 判断重点 | 安全恢复 |
| --- | --- | --- |
| 打包客户端显示 FFmpeg 运行时不可用 | `Resources/ffmpeg-runtime` 是否存在；manifest 目标、文件集、hash、权限是否匹配 | 退出应用并重新安装完整同平台发行单元，不配置系统 ffmpeg 绕过 |
| package 阶段直接失败 | 未设置两个 FFmpeg 构建变量、输入目录名不是 `ffmpeg-runtime`、目标不匹配或完整性失败 | 修复发行输入后重新 package；不要取消 require 门禁 |
| 开发 bundle 无效后没有回退 PATH | 这是显式 bundle 的失败关闭规则 | 重新组装 bundle 或移除开发 bundle 配置后再明确使用开发路径；发行包永不回退 |
| `EXECUTABLE_VERSION` | 二进制版本与 build spec 不一致 | 使用目标版本重新构建并组装，不改 manifest 冒充 |
| `EXECUTABLE_CONFIGURATION` 或 `EXECUTABLE_LICENSE` | 构建启用了 GPL / nonfree、缺少禁用参数或不能证明 LGPL | 丢弃该发行候选，使用固定 LGPL 参数重新构建 |
| `SOURCE_HASH` | 源归档与官方固定 hash 不一致 | 从固定官方地址重新取得源并核验；不修改基线迁就未知文件 |
| `BUNDLE_INTEGRITY` 或类似有限错误 | 文件缺少、额外、被改动、链接化或执行权限变化 | 在发行环境重新组装整个 bundle，再 package 完整客户端 |
| ffprobe 可用但视频打不开 | 容器或 codec 不在当前构建、文件损坏、权限或路径失效 | 用固定 MP4 先区分运行时与素材问题，再检查 M01 错误；不换未知 ffmpeg |
| 能探测但抽帧失败 | 视频解码、旋转、时间点或 PNG 输出问题 | 用中点固定取帧复验，再核对时间边界和隔离临时目录 |
| 音频提取为空 | 原素材无音轨、解码失败或 16kHz PCM 输出失败 | 先看 M01 音频轨，再用固定含 AAC 的 MP4 复验；无音轨与能力失败必须区分 |
| Windows 安装后打不开二进制 | 错误架构、DLL、ACL、签名或长路径问题 | 在 Windows x64 发行环境重建并真机安装验证；macOS 结果不能替代 |

## 3. 建议诊断顺序

1. 只记录应用版本、平台、架构、bundle 版本、能力 ID、有限错误码和调用 ID，不记录素材名、路径、帧、音频或 stderr。
2. 核对 package 是否携带 `ffmpeg-runtime-manifest.json`、两个二进制、源码归档和 notices；先判断整体 bundle 失败还是单份素材失败。
3. 在源码工作区执行 `npm --prefix apps/desktop run test:ffmpeg-runtime`，验证组装、完整性、运行配置隔离和 Forge 注入。
4. 用固定无隐私 MP4 依次执行 ffprobe、单帧 PNG、16kHz 单声道 PCM WAV；通过后再运行 `test:media-runtime` 的 M01 / M02 / M03 / M05 / M08 合同。
5. 重新执行目标平台 package，从生成应用资源目录直接运行 `ffmpeg -version` 与 `ffprobe -version`，并核对实际动态库依赖。
6. 修复后运行任务的全部 required validations。不得删除专用测试、降低完整性检查或把失败标为 skipped。

## 4. 恢复流程

```mermaid
flowchart TD
    FAIL[媒体能力失败] --> BUNDLE{固定样例也失败?}
    BUNDLE -->|否| SOURCE[检查素材轨道、格式、权限和时间]
    BUNDLE -->|是| VERIFY[核对目标、manifest、文件集、hash、权限]
    VERIFY --> FIX[在隔离发行环境修复构建输入]
    FIX --> ASSEMBLE[组装新的 ffmpeg-runtime]
    ASSEMBLE --> SAMPLE{固定 MP4 / WAV / PNG 通过?}
    SAMPLE -->|否| FIX
    SAMPLE -->|是| PACKAGE[重新 package 完整客户端]
    PACKAGE --> RETRY[重新开始新的分析调用]
    SOURCE --> RETRY
```

运行时修复不会改写产品库或历史报告。失败调用的临时帧和 WAV 仍由 Tool Broker 清理；重新分析必须创建新调用，不能把旧的部分证据拼入新报告。

## 5. 回退与防复发

- 回退安装上一份完整、同目标、已签名并通过固定样例的客户端，不只复制旧二进制。
- 正式 package 必须同时要求 FFmpeg 和学习型媒体 bundle；缺少任一必需输入立即失败。
- 每次升级归档版本、官方来源、源 hash、许可证、构建参数、changes、逐文件 manifest 和目标平台结果。
- macOS arm64 / x64、Windows x64 分别验证二进制依赖、签名、安装、卸载、长路径和真实媒体；共享单元测试不能代替真机。
- 新外部库、编码器、网络协议或硬件加速先做独立许可证与安全评估，不在排障时临时打开。
