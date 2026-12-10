# 日常开发栈的网络出口自适应：检测本机代理并按需注入 Node fetch 代理环境变量。
#
# 为什么存在：FlClash 等代理工具的 fake-ip 会劫持本机 DNS（域名被解析成
# 198.18.x.x 假地址），直连这类假地址时 TLS 常被代理内核掐断，导致 tutor/
# review 等服务的真实模型出站全挂（表象：CHAT_UNAVAILABLE: REQUEST_FAILED）。
# 实测走本机代理端口（http_proxy 形式）反而是通的，因此起栈前探测代理端口、
# 活着就注入 NODE_USE_ENV_PROXY 让 undici 走代理；代理不存在则原样直连。
#
# 用法：被 package.json 的 dev 脚本 source（`. ./scripts/dev-env.sh && ...`），
# 门禁栈（gate-stack.sh）不经过此文件，不受影响。NO_PROXY 必须排除 localhost，
# 否则 gateway → 各服务的本地互调也会被塞进代理。

# concurrently 使用管道连接各服务，不能依赖子进程的 isTTY 判断开发模式。
export LOG_FORMAT="${LOG_FORMAT:-pretty}"

: "${DEV_ENV_PROXY_PORTS:=7890 7897 6152 1087 1080}"

for DEV_ENV_PORT in $DEV_ENV_PROXY_PORTS; do
  if nc -z 127.0.0.1 "$DEV_ENV_PORT" 2>/dev/null; then
    export NODE_USE_ENV_PROXY=1
    export HTTP_PROXY="http://127.0.0.1:$DEV_ENV_PORT"
    export HTTPS_PROXY="http://127.0.0.1:$DEV_ENV_PORT"
    export NO_PROXY="localhost,127.0.0.1"
    echo "[dev-env] 检测到本机代理 127.0.0.1:${DEV_ENV_PORT}，服务出站走代理（NO_PROXY=localhost）"
    break
  fi
done
