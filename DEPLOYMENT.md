# GitHub Pages 部署说明

本项目是纯静态网站，不需要构建步骤。

## 1. 创建公开仓库

在 GitHub 中新建一个 **Public** 仓库，建议仓库名：

`charged-particle-lab`

建议不要勾选 Add a README（如果已经创建 README 也没有关系）。

## 2. 上传项目文件

将本项目根目录中的全部文件和隐藏目录上传到仓库根目录。必须保留：

- `.nojekyll`
- `.github/workflows/deploy.yml`
- `index.html`
- `styles.css`
- `src/`

## 3. 开启 GitHub Pages

进入仓库：Settings → Pages → Build and deployment → Source，选择 **GitHub Actions**。

## 4. 自动部署

向 `main` 分支推送代码后，工作流会自动部署。成功后网站地址通常为：

`https://<GitHub用户名>.github.io/charged-particle-lab/`

后续更新只需向 `main` 分支提交新版本，GitHub Actions 会自动重新部署。
