# Erupt 本机长任务

这是一项限定在公开仓库和临时容器里的评测，使用 OpenSkydive 的 `infer` 和当前本机模型。模型读取任务、执行回执与可见表单，自行选择工具、输入内容和下一次点击。执行器检查选择，只允许操作这次创建的测试容器和浏览器。运行期间没有人工代填。

## 首页系统录屏

[主片与分段说明](../../docs/benchmarks.md#录屏与核验) 展示 macOS 真实终端、IDEA、Docker Desktop 和 Chrome。临时评测工具在公开源码副本中配置了 `Build Erupt`，调用 Maven 的 `-pl erupt-deploy/erupt-docker -am -DskipTests clean package`。给启动类补上 `@EruptScan`，并在本地邀请注册后分配仅供演示的数据字典角色，转入原生登录页。镜像从 Colima 导入 Docker Desktop，模型在容器详情中核对运行状态和端口。录屏由 ScreenCaptureKit 分窗口采集。

本目录保留的 `run.mjs` 是早期个人资料回归测试。它没有桌面录制、IDEA 操作或数据字典角色，运行它会得到旧版浏览器演示。新版系统录屏用到的临时本机工具未打包为通用命令。

## 个人资料回归测试

在 OpenSkydive 源码根目录准备好项目依赖、本机模型、Git、JDK 17、Maven 3.9、可用的本地 Docker 引擎、Google Chrome 和 Playwright 对应的 ffmpeg 组件。首次运行需要联网下载 Maven 依赖和 Java 镜像。请使用独立的测试环境。

```sh
node examples/EruptLab/run.mjs
```

运行器会打印工作目录、镜像名和本机日志位置。录屏写在该目录的 `demo.webm`。构建仅在临时目录进行，可用 `LAB_M2` 指定独立的依赖缓存。执行完保留容器和数据供复核，清理时仅移除本轮打印的容器与同名镜像。

## 演示边界

- [Erupt 源码](https://github.com/erupts/erupt/tree/a21c395116774f284640d163c1f1d2f992db6397) 固定在此次验证的提交。构建使用 Docker 模块及依赖，跳过上游测试。该脚本生成的视频开头是执行器的实时进度面板，显示模型选择与工具返回值，后半段是隔离浏览器的实际页面。
- 在临时源码副本为 Docker 启动类补上样例应用使用的 `@EruptScan`。原仓库提供登录和资料接口。本例的 `lab.html` 是专门为演示制作的页面，`LabRegistration.java` 仅在测试配置启用，通过邀请校验后创建普通 Erupt 用户。只绑定本机回环地址。不要用于生产。
- 浏览器仅在这个隔离环境内可提交注册、登录和修改个人资料。测试密码由运行器随机生成，模型和录屏看不到明文。通用网页工具仍禁止代填密码和提交。
- 登录和个人资料依次使用 Erupt 的 `/erupt-api/login`、`/erupt-api/profile`、`/erupt-api/userinfo`。经过容器重启、页面刷新和必要的重新登录，账号和新显示名称均匹配才可通过。使用 H2 文件库，删除容器会删除本轮数据。
- 这是本机模型在限定工具集内的评测。通用浮窗尚不能对任意 Git 地址执行构建或部署。
