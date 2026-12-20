# 云见

使用 Node.js 22。双击「启动云见.command」或运行 `node server.mjs`。无需安装依赖。在浏览器打开 http://localhost:8787 。创建房间后点击邀请，在同一台电脑的另一个浏览器窗口粘贴链接并加入即可测试。建议佩戴耳机，避免回声。

## 跨设备使用

在有可信证书和域名的服务器上运行，例如

```sh
HOST=0.0.0.0 PORT=8443 KEY=/path/to/key.pem CERT=/path/to/fullchain.pem node server.mjs
```

双方打开 https://你的域名:8443 。也可保留默认监听地址，在同机配置 HTTPS 反向代理，关闭 /events 的响应缓冲，读取超时应超过 15 秒。使用单个 Node 进程，房间只在内存中保存。

默认使用 Google STUN，浏览器间直连。在严格 NAT 或防火墙环境下需要自备 TURN。环境变量 ICE_SERVERS 接受 JSON 数组，例如

```sh
export ICE_SERVERS='[{"urls":"turns:turn.example.org:5349","username":"临时用户名","credential":"临时密码"}]'
```

加入房间的客户端可以看到这些凭据，请使用短期凭据。此版本适合熟人小范围试用，知道房间号即可加入，没有账号、等候室或访问限流。公开部署前应增加访问控制和限流。文字消息由服务器转发，未写入磁盘。共享屏幕替代摄像头画面，麦克风独立控制，停止共享后恢复原画面。
