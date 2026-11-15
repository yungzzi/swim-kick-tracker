# Docker 镜像部署与换机

本方案只替换计数器的应用进程。宿主机继续运行 Nginx、原网站和 Certbot。计数器仍由 Nginx 将 `/swim-kick-tracker/` 转到宿主机 `127.0.0.1:18080`；容器内部端口为 8000。

## 构建、验证与交付

在工程根目录构建并使用独立测试库运行端到端检查：

```text
docker build -t swim-kick-tracker:3.0.0-docker.1 .
python tools/docker_smoke.py swim-kick-tracker:3.0.0-docker.1
docker image save -o swim-kick-tracker-docker.tar swim-kick-tracker:3.0.0-docker.1
```

核对传输前后的 SHA-256，然后在目标 Linux 服务器运行 `docker image load -i swim-kick-tracker-docker.tar`。生产使用测试通过的版本镜像，不在服务器临时构建；换 CPU 架构需提供并测试目标平台镜像。镜像不含训练记录、账号、证书或生产环境文件。

## 在已有服务器切换

1. 核对现有 Nginx 转发、Docker 和 Compose 版本、防火墙、磁盘空间、运行服务及 SQLite 数据。备份正式库和旧部署配置。从已验证的快照恢复一份独立测试库，在备用回环端口验证容器。不要用正在被旧应用写入的正式目录试跑。
2. 把 `compose.yaml` 放到 `/opt/swim-kick-tracker-docker`，用 `deploy/docker.env.example` 建立 `/etc/swim-kick-tracker.docker.env`。UID/GID 要匹配正式库的属主；挂载整个数据目录，并确认 SQLite 文件存在。填正确的 HTTPS 来源与子路径。实测容器看到的 Nginx 连接地址后填入 `SWIM_TRUSTED_PROXY`；使用单个可信地址，不使用通配符。
3. 先停止旧备份定时器并确认没有备份正在执行。停止旧应用后，把 Compose 切换到正式数据目录和 18080，运行下列命令。通过公网验证子路径、原网站、已登录页面和数据，确认 18080 没有发布到公网。确认新服务正常后再禁用旧应用的开机启动，保留旧文件供回退。

```bash
cd /opt/swim-kick-tracker-docker
sudo docker compose -p swim-kick-tracker --env-file /etc/swim-kick-tracker.docker.env up -d --wait --pull never
```

4. 将新版 backup service/timer 安装到 `/etc/systemd/system`，重新加载 systemd，手动运行服务并验证备份可恢复，再启用新版 timer。可继续使用 Nginx 与 Certbot 的现有配置和续期任务。若切换失败，先停止容器，确认释放 18080，再启动旧应用和旧备份定时器。版本兼容时保留同一份正式库和最新记录。

日常更新只需更换 `SWIM_IMAGE` 并用同一 Compose 项目执行 `up -d --wait --pull never`。若删除并重建了 Docker 网络，重新核对 Nginx 的可信代理地址，原网关地址不一定会复用。

## 换机

搬运镜像、Compose、运行配置和**最新的已验证 SQLite 备份**；原静态网站需单独迁移。新机准备 Docker、Nginx、防火墙和证书续期；新公网 IP 需要更新公网来源和 IP 证书。先用副本演练；正式切换前停止旧服务写入，制作最后的 SQLite 快照，恢复到新机并核对条数、累计里程和最新记录，再开放新机写入。恢复命令会清除已有登录会话，账号保留。
