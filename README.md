# 旗迹 · 国旗队队务微信小程序

供高校国旗队在微信内办理队务。队员可以查看日程、请假、查询考勤和借还物资。负责队务的成员可以发布训练与任务、登记考勤、审批借还和管理队员。小程序使用所在队伍的 Flag 账号，权限由该队的后端校验。

这个仓库包含微信原生 TypeScript 客户端、本地 API 转发服务和生产用 Caddy 配置。队员账号、数据库、邮件投递和网页版由各队自己的 Flag 后端提供。

编译小程序和运行测试可以独立完成。已有兼容 Flag 后端的队伍可以直接联调。首次部署请从配套仓库下载同时包含 `docker-compose.yml`、`apps/api/` 和数据库迁移的源码版本，再启动本队服务。[配套后端 Flag-Public](https://github.com/XuRiddle/Flag-Public)

## 在本机运行

1. 安装 Node.js 22 或更高版本，下载小程序并运行类型检查和自动化测试。这一步可以独立完成。

   ```sh
   git clone https://github.com/XuRiddle/Flag-WeChat-Public.git
   cd Flag-WeChat-Public
   npm ci
   npm run check
   ```

2. 准备兼容的 Flag 后端。使用配套仓库提供的 Docker Compose 演示环境时，在**后端仓库**根目录运行以下命令。健康接口应返回包含 `"status":"ok"` 的 JSON。队员管理、分组考勤和邮件模板等功能需要包含迁移 `069_notification_templates.sql` 及相应 API 的版本。

   ```sh
   docker compose up -d --build
   curl http://127.0.0.1:3000/api/health
   ```

3. 在**小程序仓库**根目录启动转发服务，并保留该终端。它默认把 `http://127.0.0.1:3001/api` 转发到本机的 3000 端口。如果后端使用其他本机端口，可先设置环境变量 `FLAG_UPSTREAM`，例如 `http://127.0.0.1:3100`。

   ```sh
   npm run api
   ```

4. 用微信开发者工具导入小程序仓库根目录，项目配置使用游客 AppID 占位。仅在模拟器本地联调时，勾选本地设置中的「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」，然后编译。使用刚启动的后端中的演示账号登录。真机的回环地址指向手机自身，真机联调可将 `develop` 改为自己的 HTTPS 测试网关。

## 为本队配置

| 用途 | 配置位置 | 填写内容 |
| --- | --- | --- |
| 小程序身份 | [project.config.json](project.config.json) 中的 `appid` | 本队在微信公众平台取得的 AppID |
| 开发、体验和正式环境 | [miniprogram/config.ts](miniprogram/config.ts) 中的 `develop`、`trial`、`release` | 对应环境的 API 基址。例如 `https://team.example.org/mini/api`，请换成本队域名。体验版与正式版默认留空 |
| 登录页与工作台队名 | [登录页](miniprogram/pages/login/index.wxml) 和 [工作台](miniprogram/pages/index/index.wxml) | 将「国旗护卫队」改为本队对外展示的名称 |
| 书院选项 | [书院列表](miniprogram/lib/colleges.ts) | 默认使用「第一书院」至「第六书院」。采用自定义名称时，请同步更新后端校验、数据约束和已有记录 |

## 让体验版和正式版连接本队服务器

先按配套后端的生产部署说明配置本队域名、HTTPS 和数据库。下面的命令在**后端仓库根目录**用 Bash 执行，假设后端使用配套的生产 Compose 配置。如果部署还用了其他覆盖文件，保留它们原来的次序。

1. 把本仓库的 [mini-api.caddy](deploy/mini-api.caddy) 和 [compose.mini-api.yml](deploy/compose.mini-api.yml) 复制到后端的 `deploy/` 目录。用以下命令复制正在使用的 Caddy 配置。

   ```sh
   dc() { docker compose --env-file deploy/.env.production -f deploy/compose.production.yml "$@"; }
   dc exec -T web cat /etc/caddy/Caddyfile > deploy/Caddyfile.with-mini
   ```

2. 编辑 `deploy/Caddyfile.with-mini`，在提供网站的站点块内、通用 `handle` 之前添加以下一行。保留原有的网站和健康检查配置。

   ```caddyfile
   import /etc/caddy/mini-api.caddy
   ```

3. 验证配置，再重新创建 Web 容器以加载网关。重建期间网站连接可能短暂中断。日后更新后端部署也需带上相同的 Compose 覆盖文件。

   ```sh
   dc -f deploy/compose.mini-api.yml run --rm --no-deps --entrypoint caddy web \
     validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
     dc -f deploy/compose.mini-api.yml up -d --no-deps --no-build web
   ```

4. 用本队域名访问 `https://team.example.org/mini/api/health`，应返回后端的健康检查 JSON。网关将小程序使用的接口转发至同一 Docker 网络的 `api:3000`，并对需要 PATCH 的指定接口做方法转换。

5. 在微信公众平台把本队的 HTTPS 域名登记为 `request` 合法域名，在客户端填写 `trial` 或 `release`，再用本队 AppID 上传。体验版可使用单独的测试后端，让试用产生的考勤与借还记录留在测试数据库。

## 许可证

项目采用 MIT 许可证。友校可以自行部署、修改和分发，分发时须保留版权与许可声明。随附微信类型定义保留腾讯的原始版权与许可声明。[查看许可证](LICENSE)
