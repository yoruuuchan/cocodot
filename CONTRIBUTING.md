# 参与 CocoDot

欢迎提交问题、文档修正和代码改动。报告问题时请说明版本、平台、复现步骤和实际表现。涉及地图或备份时，请使用虚构点位并清理账号、服务密钥、个人坐标及照片等信息。

## 提交改动

1. 按 [构建说明](BUILDING.md)搭建环境，尽量让一次改动聚焦一个问题。
2. 前端改动运行 `npm run typecheck --prefix frontend` 和 `npm run build --prefix frontend`。后端改动运行 `uv run --locked pytest -q` 和 `uv run --locked ruff check backend`。
3. 提交 Pull Request 时写明用户可见的效果与验证结果。引入依赖、引用他人代码或素材时，说明来源、版本和许可，并同步更新对应的声明。请保留已有的上游版权和许可。

## 贡献许可

当你有意向本项目提交供纳入的原创贡献时，你同意以 [GNU AGPL v3.0 only](LICENSE) 许可你有权许可的部分，并为该部分授予 [ADDITIONAL_PERMISSION.md](ADDITIONAL_PERMISSION.md) 所述的同一 §7 额外权限。第三方材料按各自的上游许可处理。提交前请确认你有权提供贡献，并标明其包含的第三方材料。
