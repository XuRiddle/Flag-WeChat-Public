# 旗迹 · 国旗队队务微信小程序

供高校国旗队自行部署的微信小程序。队员可以查日程、请假、查看考勤和借还物资。负责队务的成员可以按权限发布训练和任务、登记考勤、管理队员及处理审批。每支队伍使用自己的 Flag 账号、数据库、微信 AppID 和服务域名。

本仓库包含微信原生 TypeScript 客户端、本地转发服务和生产 Caddy 网关。[配套后端 Flag-Public](https://github.com/XuRiddle/Flag-Public)

## v0.2.0 更新

| 入口 | 更新内容 |
| --- | --- |
| 日程与考勤 | 查看训练和任务的逐场安排。场次详情支持取消留档、预览抹除和 3 秒撤销保护。已封账场次为只读 |
| 通知与催办 | 保留纯文本邮件和个人模板。后端支持图片时，可从微信聊天选图、预览并回看发送记录，由管理员配置限额 |
| 队员与队伍 | 支持读取新版部门、职务和任职目录。兼容旧后端的注册和队员管理采用原有组别。个人资料可分别保存手机、邮箱和书院 |
| 系统设置 | 学期管理、志愿时长、训练默认值、业务快照。文件下载由后端按权限校验 |
| 登录与外观 | 两套主题、内置通用素材、登录海报动效和节日装饰。新版后端可从开发者中心同步网页与小程序的外观设置 |

## 后端兼容性

- **使用现有 Flag-Public。** 公开后端含数据库迁移至 `069_notification_templates.sql`。可用于基础登录、队务日程、请假、考勤、物资、纯文本通知和既有系统设置。旧版任务安排接口返回按队员汇总的数据。邮件投递需要在后端配置本队 SMTP。
- **接入完整功能。** 自建后端需要实现新版部门目录和任职、外观设置、邮件图片等接口。数据迁移应覆盖对应功能，例如 `083_mini_poster_motion.sql`、`084` 系列的分队考勤权限、`085` 系列的开发者权限。升级后端时通过其部署流程应用迁移。
- 网关会按请求方法转发小程序用到的接口，把指定路径的 POST 方法重写为 PATCH。权限、学期范围和写入校验由后端执行。

## 本机运行

1. 安装 Node.js 22 或更高版本，下载小程序并检查。

   ```sh
   git clone https://github.com/XuRiddle/Flag-WeChat-Public.git
   cd Flag-WeChat-Public
   npm ci
   npm run check
   ```

2. 在另一个终端启动带演示账号的配套后端。需要 Docker 和 Compose。健康接口应返回含 `"status":"ok"` 的 JSON。

   ```sh
   git clone https://github.com/XuRiddle/Flag-Public.git
   cd Flag-Public
   docker compose up -d --build
   curl http://127.0.0.1:3000/api/health
   ```

3. 在**小程序仓库**根目录运行 `npm run api`。本机客户端请求 `http://127.0.0.1:3001/api`，转发服务默认连接 `http://127.0.0.1:3000`。上游使用其他地址时，通过环境变量 `FLAG_UPSTREAM` 配置。
4. 用微信开发者工具导入小程序仓库根目录，使用项目中的游客 AppID 占位。在模拟器联调时关闭合法域名校验，编译后用公开后端 README 中的演示账号登录。真机联调时，把 `develop` 指向自己的 HTTPS 测试网关。

## 为本队配置

| 需要配置的项目 | 修改位置 |
| --- | --- |
| 微信 AppID | 用本队 AppID 替换 `touristappid`。[微信项目配置](project.config.json) |
| 体验版与正式版 API | 分别填写 `trial` 和 `release`，使用本队的 HTTPS 地址，路径以 `/mini/api` 结尾。[小程序环境配置](miniprogram/config.ts) |
| 队伍名称 | 可替换页面中的「国旗护卫队」。[登录页](miniprogram/pages/login/index.wxml) · [主页](miniprogram/pages/index/index.wxml) |
| 书院名称 | 默认使用第一至第六书院。改名时同步维护后端校验、数据库约束与现有记录。[书院选项](miniprogram/lib/colleges.ts) |
| 自有高清素材 | 默认使用仓库内置素材。站点部署本队的 `/mini-artwork.json` 和 WebP 后，可开启 `remoteArtworkEnabled`。开发环境可配置 `localArtworkSite`。清单使用 `version: 1` 及 `assets` 映射，键名和路径格式见源码。[小程序环境配置](miniprogram/config.ts) · [素材加载](miniprogram/lib/artwork.ts) |

## 接入体验版与正式版

1. 先部署本队的 Flag 后端和 HTTPS 网站。[Flag-Public 生产部署指南](https://github.com/XuRiddle/Flag-Public/blob/main/deploy/README.md)
2. 把 [mini-api.caddy](deploy/mini-api.caddy) 和 [compose.mini-api.yml](deploy/compose.mini-api.yml) 放入**后端部署目录**的 `deploy/`。以下示例用 Bash 在后端仓库根目录执行，已有额外 Compose 参数时沿用当前配置。首次接入时执行两条复制命令。已接入的实例备份并替换网关文件，沿用现有的 `Caddyfile.with-mini`。

   ```sh
   dc() { docker compose --env-file deploy/.env.production -f deploy/compose.production.yml "$@"; }
   dc exec -T web cat /etc/caddy/Caddyfile > deploy/Caddyfile.with-mini.new &&
   test -s deploy/Caddyfile.with-mini.new &&
   mv deploy/Caddyfile.with-mini.new deploy/Caddyfile.with-mini
   ```

3. 确认 `deploy/Caddyfile.with-mini` 的网站站点块包含一行 `import /etc/caddy/mini-api.caddy`。验证通过后重建 Web 容器。后续重建 Web 服务时，继续带上这份 Compose 覆盖配置。

   ```sh
   dc -f deploy/compose.mini-api.yml run --rm --no-deps --entrypoint caddy web \
     validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
     dc -f deploy/compose.mini-api.yml up -d --no-deps --no-build --force-recreate web
   ```

4. 从小程序仓库用以下命令检查本队 API。把示例域名换成实际域名。使用迁移至 069 的公开后端时加 `--core`，接入全部新版接口时去掉该参数。检查范围是公开 GET 的 200 JSON 和受保护 GET 的匿名 401 JSON。

   ```sh
   npm run check:https -- https://team.example.org/mini/api --core
   ```

5. 在微信公众平台登记本队域名为 `request`、`uploadFile` 和 `downloadFile` 合法域名。填入对应的 API 地址与 AppID，上传体验版。用本队测试账号真机验证登录、考勤和所用的上传下载功能后，再提交正式版。体验版可连接独立测试后端。

## 许可证

MIT 许可证允许各队自行部署、修改和再分发。分发时保留版权和许可声明。随附的微信 TypeScript 类型定义保留腾讯的原始许可声明。[LICENSE](LICENSE)
