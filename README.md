# DeepSeek 桌面版

仅一行网址，轻量高效

DeepSeek 桌面版是一个基于 Tauri 构建的轻量级桌面客户端，帮助你将 DeepSeek 的在线聊天体验以原生桌面应用的方式打开使用。

## 项目简介

这个项目通过 Tauri 将 DeepSeek 网页端包装为桌面应用，具备以下特点：

- 以独立窗口运行，方便快速打开
- 支持常见桌面窗口体验，如调整大小、居中显示等
- 基于现代前端与 Rust 后端，兼顾轻量和稳定性
- 适合希望把 DeepSeek 体验固定在桌面环境中的用户

> 说明：本项目并不提供 DeepSeek 服务本身，而是将官方网页端以桌面应用形式嵌入到本地窗口中使用。

## 功能特点

- 简洁的桌面入口
- 直接访问 DeepSeek 对话界面
- 可作为日常工作或学习场景下的快速入口

## 开发环境要求

- Node.js 18 或更高版本
- pnpm
- Rust 工具链（用于 Tauri 构建）

## 本地运行

1. 安装依赖：
   ```bash
   pnpm install
   ```

2. 启动开发版应用：
   ```bash
   pnpm tauri dev
   ```

3. 打包生成安装文件：
   ```bash
   pnpm tauri build
   ```

## 项目结构

- src：前端页面与静态资源
- src-tauri：Tauri 配置、Rust 后端与打包设置

## 许可证

本项目采用 MIT 许可证。详情请查看 LICENSE 文件。

## 贡献说明

欢迎提交问题、建议或改进。你可以直接在仓库中提交 Pull Request。
