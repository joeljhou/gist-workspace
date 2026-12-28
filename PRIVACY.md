# Gist 工作台隐私政策

更新日期：2026-12-28

Gist 工作台使用浏览器已有的 GitHub 登录状态，由浏览器直接向 GitHub Gist（`gist.github.com`）及其官方 Raw 文件分发域名（`gist.githubusercontent.com`）读取、搜索、创建或编辑 Gist。新增的 `gist.github.com` 与 `gist.githubusercontent.com` 主机权限（油猴版对应 `@connect` 声明）仅用于读取公开或你有权访问的 Gist Raw 文件内容（例如 Markdown 源码及被网页截断的文件），且请求仅限 Gist Raw 路径白名单。访问 GitHub 页面、文件和头像以及提交你发起的操作时，数据会按 GitHub 的规则发送至 GitHub。工作台没有自己的账户、遥测服务或开发者自有服务器，也不收集或上传你的浏览记录、Gist 内容或扩展设置到开发者的服务器。

工作台在普通 HTTP/HTTPS 网页上提供悬浮球和选区创建入口。通过菜单用选区创建时，选中的文本会临时存放在浏览器内并填入新标签页的草稿。你保存草稿时，文本才会提交给 GitHub Gist。在 GitHub Gist 页面，工作台会读取 GitHub 提供的列表、文件和表单来呈现界面，并在你操作时提交对应请求。

界面语言、主题、代码换行偏好以及悬浮球的显示状态和位置保存在浏览器本地。通过新标签页打开代码库或创建页时，目标页面的信息会临时保存在浏览器内。可在工作台控制面板中更改悬浮球设置。

如果有疑问，可以在 [项目 Issues](https://github.com/joeljhou/gist-workspace/issues) 联系维护者。请勿在公开问题里贴私人 Gist、令牌或其他敏感信息。
