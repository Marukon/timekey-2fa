# TimeKey 2FA 安全审计与移动端改进清单

本文件记录静态审查结果，不是渗透测试或安全认证。**不要在真实密钥或生产数据库上试验恢复。**

## 已检查的主要路径

- `public/api.php`：JSON POST、CSRF token、权限门禁、导出重新验证密码、批量大小限制。
- `app/lib/http.php`：HTTPS/loopback、Cookie、CSP、会话失效。
- `app/lib/vault.php`：Argon2id、secretbox、SQLite、登录限流。
- `app/lib/accounts.php`：输入校验、OTP、HOTP 计数器、图标验证。
- `app/src/ui.js`、`app/src/app.js`、`app/src/batch.js`：文本渲染、网络请求、导入预览和本地锁定。
- `public/style.css`：320–650px 的响应式规则和粗指针触控尺寸。

## 安全观察与后续检查

| 领域 | 现有保护 | 未完成的验证或风险 |
| --- | --- | --- |
| XSS | 主要动态文本使用 `textContent` / `new Option`，CSP 限制脚本来源 | 逐个审查其他前端模块的 HTML sink、第三方 QR 解析器及 SVG/图标；用恶意 issuer/name 样本做浏览器测试。不能据此宣称无 XSS。 |
| CSRF | API POST 需要 JSON 与会话 CSRF header，Cookie SameSite=Strict | 验证跨站表单、跨站 fetch、过期 CSRF、多标签页重新登录的行为。 |
| 会话 | 登录更换 session ID，15 分钟空闲/12 小时绝对期限，HttpOnly Cookie | 测试多设备撤销、会话存储权限、反向代理 TLS、浏览器恢复及锁定网络失败场景。 |
| 密钥 | 数据库 secretbox + Argon2id，普通账号列表不返回 secret | 解锁的服务器进程可解密；导出 JSON 包含明文密钥。检查日志、备份路径、浏览器下载和剪贴板生命周期。 |
| HOTP | 已加入同类型账号计数器回退保护 | 类型切换和密钥替换仍需业务规则及回归测试；旧备份恢复可能导致计数器落后。 |
| 供应链 | 静态脚本本地提供，不依赖 CDN | 运行依赖审计、构建产物一致性检查及 GitHub Actions。 |

## 加密备份（服务器 CLI）

仓库 `app/bin/backup.php` 已实现独立口令的 Argon2id + secretbox 加密快照、`create` 和 `restore`。恢复拒绝覆盖已有 `vault.sqlite`，并执行 SQLite 完整性检查。

建议流程：

1. 在仅管理员可访问的终端执行 `php app/bin/backup.php create /secure/location/vault.tkbackup`，按提示从 stdin 输入**独立于主密码**的备份口令。备份文件不得放在 Web 根目录。
2. 执行 `php app/bin/verify-backup.php /secure/location/vault.tkbackup`，输入相同口令；工具验证认证标签、SQLite 完整性与保险库结构，不修改当前数据库。
3. 在隔离的测试实例，停止 PHP 写入，将 `XUHUAUTH_DATA_DIR` 指向**空目录**，执行 `php app/bin/backup.php restore /secure/location/vault.tkbackup`。确认原主密码可解锁、账号数与 HOTP 计数器一致。
4. 单独保管备份口令和各服务恢复码；忘记备份口令无法恢复此加密备份。

注意：备份恢复到旧时间点会使 HOTP 计数器回退。不要直接覆盖线上数据库。验证工具将临时解密数据写到服务器系统临时目录，确保该目录可信、仅管理员可访问并使用加密磁盘。

## 移动端（优先于键盘快捷键与无障碍专项）

- 320px / 360px / 390px / 430px 宽度下检查列表行是否溢出，尤其是验证码已显示、长服务名、编辑按钮和分组选择。
- 触控目标尽量达到 44×44 CSS px；保留现有粗指针样式，并在真机上检查相邻按钮误触。
- 软键盘打开时验证 `dialog` 滚动、批量导入预览及底部操作按钮可见性。
- 测试 iOS Safari、Android Chrome 的剪贴板权限失败提示、切后台隐藏验证码和横竖屏切换。
- 不增加用户明确排除的键盘快捷键功能或无障碍专项改造；保留现有原生语义与安全相关焦点行为。

## 合并门槛

- PHP lint：`php -l app/lib/accounts.php`、`php -l app/lib/http.php`、`php -l app/bin/backup.php`、`php -l app/bin/verify-backup.php`。
- 回归：`php app/bin/security-smoke.php`；测试备份创建、验证、篡改后拒绝、错误口令拒绝、空目录恢复、覆盖拒绝。
- `pnpm install --frozen-lockfile && pnpm run build`，检查生成的 `public/app.js` 是否与源码一致。
- 真实移动设备测试后再合并。当前文档与工具提交不代表上述测试已经通过。
