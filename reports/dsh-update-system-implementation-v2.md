# DSH 更新系统实施细分报告 v2

## 1. v2 范围

本报告把 v1 的产品方案细分为可执行的模块、接口、数据、状态机、失败处理和验收标准。

第一版实现目标：

```text
关于区块
+ 当前版本展示
+ DSH 版本展示
+ 最新版本检查
+ 本地修改状态展示
+ 非覆盖升级
+ 备份
+ 启动验证
+ 失败回滚
```

以下能力暂不作为第一版默认流程：

- 自动三方合并；
- 逐项覆盖升级；
- 修改用户配置语义；
- 自动修改用户的自定义代码；
- 自动发布新版本。

## 2. 版本模型

系统需要同时展示三个版本维度：

### 2.1 Desktop 版本

来源：

```text
src-tauri/tauri.conf.json
```

用途：

- 显示桌面外壳版本；
- 标识安装包版本；
- 与 Tauri updater 的版本比较。

### 2.2 DSH 运行时版本

来源优先级：

1. 内置 runtime 的 `node_modules/@deepseek-ai/dsh/package.json`；
2. 运行时入口附近的 package metadata；
3. 启动时生成的 manifest。

用途：

- 显示内置 Harness 版本；
- 与远端 DSH release 比较；
- 生成运行时升级报告。

### 2.3 本地覆盖状态

不把它当成普通版本号，而是单独显示：

```text
clean
local-overrides
unknown
```

其中：

- `clean`：当前运行时与记录的官方基线一致；
- `local-overrides`：存在本地覆盖或本地修改；
- `unknown`：缺少可靠基线，不能安全判断覆盖关系。

`unknown` 不应被当成 clean，也不应允许默认覆盖升级。

## 3. 运行时 Manifest

### 3.1 Manifest 文件

建议放在：

```text
src-tauri/resources/harness/.dsh-runtime-manifest.json
```

安装后随 runtime 一起保存；升级期间使用临时副本，不直接破坏正式 manifest。

### 3.2 推荐字段

```ts
interface RuntimeManifest {
  schemaVersion: 1
  desktopVersion: string
  dshVersion: string
  buildId: string
  createdAt: string
  runtimeSource: 'published' | 'workspace-overlay' | 'mixed'
  packages: Record<string, RuntimePackageManifest>
}

interface RuntimePackageManifest {
  version: string
  source: 'published' | 'local-overlay'
  files: Record<string, string>
}
```

文件 hash 使用 SHA-256。

### 3.3 Manifest 生成时机

第一版在以下时机生成或更新：

- `prepare-harness-runtime.ps1` 完成后；
- 本地覆盖包复制完成后；
- Tauri 打包前；
- 运行时安装成功后。

Manifest 写入必须采用临时文件加原子替换：

```text
write .tmp
flush
rename .tmp → manifest
```

## 4. 远端版本检查

### 4.1 远端信息格式

建议使用一个受信任的 JSON 清单：

```json
{
  "latest": "0.1.0-rc.7",
  "publishedAt": "2026-08-24T00:00:00Z",
  "runtimeUrl": "https://.../dsh-runtime.zip",
  "runtimeSha256": "...",
  "releaseNotesUrl": "https://...",
  "requiredDesktopVersion": "0.1.0"
}
```

### 4.2 校验要求

客户端收到远端信息后必须检查：

- JSON 结构；
- 版本号格式；
- URL 必须是 HTTPS；
- hash 必须是合法 SHA-256；
- `requiredDesktopVersion` 是否兼容；
- 更新包大小是否在允许范围内。

远端响应只作为数据读取，不能执行其中的命令或脚本。

### 4.3 检查状态

关于区块使用以下状态：

```text
idle
checking
up-to-date
available
error
```

更新按钮在 `checking` 和更新执行期间禁用。

## 5. 更新包

第一版建议使用完整、独立的 Harness runtime 压缩包，而不是在线逐文件下载。

更新包至少包含：

```text
runtime/
manifest.json
release-notes.md 或 release metadata
```

下载后流程：

```text
下载临时文件
→ 校验大小
→ 计算 SHA-256
→ 校验签名或可信 release 信息
→ 解压到临时目录
→ 检查入口 bin.js
→ 检查 manifest
→ 执行冲突分析
```

不允许直接在正式 runtime 目录内边下载边覆盖。

## 6. 冲突分析

### 6.1 分析输入

```text
base manifest：当前版本的官方基线
current files：当前运行时实际文件
remote files：新版本文件
```

### 6.2 文件分类

```ts
type UpdateFileState =
  | 'unchanged'
  | 'remote-only'
  | 'local-only'
  | 'remote-changed'
  | 'local-changed'
  | 'conflict'
  | 'unknown'
```

### 6.3 判定规则

```text
current == base && remote != base
    → remote-changed，直接更新

current != base && remote == base
    → local-changed，保留本地

current != base && remote != base && current != remote
    → conflict

缺少 base hash
    → unknown
```

比较对象应该是文件 hash，必要时再对文本文件生成统一 diff。

### 6.4 风险等级

```text
low      配置或文案，小范围文本变化
medium   客户端 UI 或非核心插件
high     Host API、运行时入口、沙箱、权限、原生模块
critical Tauri 外壳、升级器、启动器、数据库迁移
```

第一版遇到 `high` 或 `critical` 冲突时只允许：

- 非覆盖保留；
- 用户明确覆盖；
- 取消。

不自动合并。

## 7. 非覆盖升级流程

### 7.1 用户操作

用户点击：

```text
非覆盖升级
```

### 7.2 执行步骤

```text
1. 确认目标版本
2. 确认应用和 Harness 状态
3. 停止 Harness
4. 创建备份目录
5. 解压远端 runtime 到 staging
6. 按文件状态复制无冲突文件
7. 保留 local-changed/conflict/unknown 文件
8. 写入新的 manifest，记录保留项
9. 启动新 runtime
10. 等待端口和健康状态
11. 成功后删除临时 staging
12. 失败则回滚备份
```

### 7.3 结果报告

```ts
interface UpdateReport {
  mode: 'non-overwrite'
  targetVersion: string
  updatedFiles: string[]
  preservedFiles: string[]
  conflicts: ConflictEntry[]
  backupPath: string
  verification: 'passed' | 'failed'
  rollback: 'not-needed' | 'succeeded' | 'failed'
}
```

## 8. 备份与回滚

### 8.1 备份范围

至少备份：

- 当前 runtime 目录；
- 当前 manifest；
- 当前用户自定义资源；
- 与运行时相关的版本记录。

用户会话数据和凭据不应被更新器覆盖；它们应由现有 Host 数据目录独立管理。

### 8.2 原子切换

不要直接删除正式 runtime 后复制新文件。推荐：

```text
runtime-current/
runtime-staging/
runtime-backup-<timestamp>/
```

完成验证后切换一个指针或目录名称。

如果平台不方便重命名正在运行的目录：

1. 停止 Harness；
2. 将当前目录改名为 backup；
3. 将 staging 改名为 current；
4. 启动验证；
5. 失败时反向改名恢复。

### 8.3 回滚触发条件

以下任一条件失败都应回滚：

- runtime 入口缺失；
- 依赖目录不完整；
- Harness 无法启动；
- 端口在超时内未开放；
- 健康检查失败；
- 首次 API 请求失败；
- manifest 无法读取；
- 进程启动后立即退出。

## 9. 关于区块的 UI 状态

建议页面结构：

```text
关于
├─ Desktop 版本
├─ DSH 版本
├─ 本地修改状态
├─ 最新版本
├─ 发布说明
├─ 检查更新
└─ 更新操作
```

存在冲突时增加：

```text
升级风险
├─ 冲突数量
├─ 高风险文件数量
├─ 查看对比报告
├─ 非覆盖升级
├─ 非覆盖解决
├─ 覆盖升级
└─ 取消
```

覆盖升级页面只显示冲突项，非冲突项不需要用户勾选。

## 10. 第一版验收标准

### 版本展示

- 能显示 Desktop 版本；
- 能显示内置 DSH 版本；
- 运行时缺失时显示明确错误；
- 能显示本地覆盖状态。

### 检查更新

- 检查期间按钮禁用；
- 无新版本时显示 up-to-date；
- 有新版本时显示版本号和发布说明链接；
- 网络失败不会修改本地文件；
- 非 HTTPS 或 hash 缺失的远端信息被拒绝。

### 非覆盖升级

- 非冲突文件可以更新；
- 本地修改文件不会被覆盖；
- 升级前自动备份；
- 启动失败自动回滚；
- 结果报告列出更新和保留文件。

### 安全

- 不在正式目录中直接解压下载内容；
- 更新包校验失败不执行；
- 不覆盖用户会话和凭据；
- 用户取消后当前版本保持不变；
- 高风险文件不自动合并。

## 11. 后续版本

### v3：非覆盖解决

增加文本文件三方合并：

- 只对明确可合并的文本文件尝试；
- 二进制和高风险文件不自动合并；
- 记录每个合并结果；
- 合并后启动验证失败自动回滚；
- 用户可以查看合并 diff。

### v4：覆盖升级

增加：

- 冲突文件逐项勾选；
- 覆盖前风险确认；
- 覆盖前备份；
- 覆盖后启动验证；
- 覆盖结果和回滚入口。

### v5：桌面外壳更新统一

将 Harness runtime 更新和 Tauri 外壳 updater 统一到同一个关于页面，但仍保持两个独立回滚边界：

```text
Desktop updater rollback
Harness runtime rollback
```

## 12. 结论

第一版不追求自动解决所有冲突，而是先提供一个可靠的升级安全网：

```text
识别版本
→ 识别本地修改
→ 下载并校验
→ 备份
→ 非冲突部分升级
→ 保留风险文件
→ 启动验证
→ 失败回滚
→ 输出报告
```

这条路径能够在不覆盖个性化修改的前提下持续获得官方更新，是后续自动合并和可选覆盖升级的基础。
