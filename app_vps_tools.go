package main

import (
	"fmt"
	"net"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

type VPSReinstallRequest struct {
	Host        string `json:"host"`
	Port        int    `json:"port"`
	User        string `json:"user"`
	Password    string `json:"password"`
	Engine      string `json:"engine"` // "auto" | "reinstall" | "osmutation"
	TargetOS    string `json:"targetOS"`
	OSVersion   string `json:"osVersion"`
	NewPassword string `json:"newPassword"`
	NewSSHPort  int    `json:"newSSHPort"`
	MirrorCN    bool   `json:"mirrorCN"`
}

func shellSingleQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}

// checkCloudImageHardware 校验 bin456789/reinstall 云镜像最低硬件门槛：
// 需满足 (256MB 内存 + 1.5GB 可用磁盘) 或 (512MB 内存 + 1GB 可用磁盘)
func checkCloudImageHardware(ramMB, availDiskMB int) (bool, string) {
	if ramMB <= 0 && availDiskMB <= 0 {
		return true, "未能读取精确内存/磁盘数值，建议确认满足 ≥256MB内存+1.5GB磁盘 或 ≥512MB内存+1GB磁盘"
	}
	cond1 := ramMB >= 256 && availDiskMB >= 1536
	cond2 := ramMB >= 512 && availDiskMB >= 1024
	if cond1 || cond2 {
		return true, fmt.Sprintf("满足云镜像重装要求（总内存 %dMB / 根分区可用 %dMB）", ramMB, availDiskMB)
	}
	return false, fmt.Sprintf("硬件资源不足：当前总内存 %dMB、根分区可用 %dMB，不满足云镜像最低要求（需 ≥256MB内存+1.5GB磁盘 或 ≥512MB内存+1GB磁盘）", ramMB, availDiskMB)
}

func runVPSCommand(host string, port int, user, password, cmd string, timeout time.Duration) (string, time.Duration, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return "", 0, fmt.Errorf("请先填写 VPS IP 或域名")
	}
	if port <= 0 || port > 65535 {
		port = 22
	}
	user = strings.TrimSpace(user)
	if user == "" {
		user = "root"
	}

	cfg := &ssh.ClientConfig{
		User:            user,
		Auth:            []ssh.AuthMethod{ssh.Password(password)},
		HostKeyCallback: ssh.InsecureIgnoreHostKey(),
		Timeout:         timeout,
	}

	start := time.Now()
	addr := net.JoinHostPort(host, strconv.Itoa(port))
	client, err := ssh.Dial("tcp", addr, cfg)
	if err != nil {
		return "", time.Since(start), err
	}
	defer client.Close()

	session, err := client.NewSession()
	if err != nil {
		return "", time.Since(start), err
	}
	defer session.Close()

	type cmdRes struct {
		out []byte
		err error
	}
	ch := make(chan cmdRes, 1)
	go func() {
		o, e := session.CombinedOutput(cmd)
		ch <- cmdRes{out: o, err: e}
	}()

	select {
	case res := <-ch:
		return string(res.out), time.Since(start), res.err
	case <-time.After(timeout):
		_ = session.Close()
		return "", time.Since(start), fmt.Errorf("远程命令执行超时（超过 %v）", timeout)
	}
}

// V10ProbeAndInspectVPS 探测 VPS 连通性、已装安全组件、虚拟化类型及云镜像重装硬件门槛
func (a *App) V10ProbeAndInspectVPS(host string, port int, user, password string) map[string]interface{} {
	inspectScript := `sh -c '
OS_NAME=$(grep -E "^PRETTY_NAME=" /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d "\"")
[ -z "$OS_NAME" ] && OS_NAME=$(uname -s)
KERNEL=$(uname -r)
ARCH=$(uname -m)
VIRT=$(systemd-detect-virt 2>/dev/null || echo "none")
CPU_CORES=$(nproc 2>/dev/null || echo "1")
MEM_TOTAL_MB=$(awk "/^MemTotal:/ {printf \"%d\", \$2/1024}" /proc/meminfo 2>/dev/null || echo "0")
MEM_INFO=$(free -m 2>/dev/null | awk "/^Mem:/ {printf \"%sMB / %sMB\", \$3, \$2}")
DISK_AVAIL_MB=$(df -Pm / 2>/dev/null | awk "NR==2 {print \$4}" || echo "0")
DISK_INFO=$(df -h / 2>/dev/null | awk "NR==2 {printf \"%s / %s (可用 %s)\", \$3, \$2, \$4}")

HAS_UFW="no"
if command -v ufw >/dev/null 2>&1; then
  if ufw status 2>/dev/null | grep -qi "Status: active"; then HAS_UFW="active"; else HAS_UFW="installed"; fi
fi

HAS_F2B="no"
if command -v fail2ban-client >/dev/null 2>&1; then
  if systemctl is-active fail2ban >/dev/null 2>&1; then HAS_F2B="active"; else HAS_F2B="installed"; fi
fi

CC=$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo "unknown")
HAS_DOCKER="no"
command -v docker >/dev/null 2>&1 && HAS_DOCKER="installed"

HAS_CURL="no"
command -v curl >/dev/null 2>&1 && HAS_CURL="yes"
HAS_WGET="no"
command -v wget >/dev/null 2>&1 && HAS_WGET="yes"

ROOT_LOGIN=$(grep -Ei "^[[:space:]]*PermitRootLogin[[:space:]]+" /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf 2>/dev/null | tail -n 1 | awk "{print \$2}")
[ -z "$ROOT_LOGIN" ] && ROOT_LOGIN="default(yes)"
PASS_AUTH=$(grep -Ei "^[[:space:]]*PasswordAuthentication[[:space:]]+" /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf 2>/dev/null | tail -n 1 | awk "{print \$2}")
[ -z "$PASS_AUTH" ] && PASS_AUTH="default(yes)"

AGENTS=""
ps -ef 2>/dev/null | grep -E "aliyun|AliYunDun|tat_agent|ydservice|oracle-cloud-agent|qemu-ga" | grep -v grep >/dev/null 2>&1 && AGENTS="vendor-agent"
command -v cloud-init >/dev/null 2>&1 && AGENTS="${AGENTS:+$AGENTS,}cloud-init"
command -v snap >/dev/null 2>&1 && AGENTS="${AGENTS:+$AGENTS,}snapd"
[ -z "$AGENTS" ] && AGENTS="clean"

echo "OS=$OS_NAME"
echo "KERNEL=$KERNEL"
echo "ARCH=$ARCH"
echo "VIRT=$VIRT"
echo "CPU=$CPU_CORES"
echo "MEM_TOTAL_MB=$MEM_TOTAL_MB"
echo "MEM=$MEM_INFO"
echo "DISK_AVAIL_MB=$DISK_AVAIL_MB"
echo "DISK=$DISK_INFO"
echo "UFW=$HAS_UFW"
echo "F2B=$HAS_F2B"
echo "BBR=$CC"
echo "DOCKER=$HAS_DOCKER"
echo "CURL=$HAS_CURL"
echo "WGET=$HAS_WGET"
echo "ROOT_LOGIN=$ROOT_LOGIN"
echo "PASS_AUTH=$PASS_AUTH"
echo "AGENTS=$AGENTS"
'`

	out, latency, err := runVPSCommand(host, port, user, password, inspectScript, 12*time.Second)
	if err != nil {
		return map[string]interface{}{
			"ok":    false,
			"error": "SSH 连接或体检失败: " + err.Error(),
		}
	}

	kv := map[string]string{}
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if idx := strings.Index(line, "="); idx > 0 {
			kv[line[:idx]] = strings.TrimSpace(line[idx+1:])
		}
	}

	ramMB, _ := strconv.Atoi(kv["MEM_TOTAL_MB"])
	availDiskMB, _ := strconv.Atoi(kv["DISK_AVAIL_MB"])
	hwOK, hwMsg := checkCloudImageHardware(ramMB, availDiskMB)

	type featureItem struct {
		Name      string `json:"name"`
		Installed bool   `json:"installed"`
		Status    string `json:"status"`
	}

	ufwSt := kv["UFW"]
	f2bSt := kv["F2B"]
	bbrSt := kv["BBR"]
	dockerSt := kv["DOCKER"]
	curlWget := fmt.Sprintf("curl:%s / wget:%s", kv["CURL"], kv["WGET"])
	agentsSt := kv["AGENTS"]

	hwChipStatus := "满足"
	if !hwOK {
		hwChipStatus = "不足"
	}

	features := []featureItem{
		{Name: "云镜像硬件门槛", Installed: hwOK, Status: hwChipStatus},
		{Name: "UFW 防火墙", Installed: ufwSt != "" && ufwSt != "no", Status: ufwSt},
		{Name: "Fail2Ban 防爆破", Installed: f2bSt != "" && f2bSt != "no", Status: f2bSt},
		{Name: "TCP BBR 加速", Installed: bbrSt == "bbr", Status: bbrSt},
		{Name: "Docker 引擎", Installed: dockerSt == "installed", Status: dockerSt},
		{Name: "下载工具", Installed: kv["CURL"] == "yes" || kv["WGET"] == "yes", Status: curlWget},
		{Name: "Root SSH 登录", Installed: true, Status: kv["ROOT_LOGIN"]},
		{Name: "密码 SSH 登录", Installed: true, Status: kv["PASS_AUTH"]},
		{Name: "系统纯净度", Installed: agentsSt == "clean", Status: agentsSt},
	}

	var tips []string
	if ufwSt == "active" || ufwSt == "installed" {
		tips = append(tips, "检测到系统已自带 UFW（"+ufwSt+"），加固时可直接复用现有防火墙，无需重复安装。")
	}
	if f2bSt == "active" || f2bSt == "installed" {
		tips = append(tips, "检测到系统已安装 Fail2Ban（"+f2bSt+"），无需重复部署防爆破组件。")
	}
	if bbrSt == "bbr" {
		tips = append(tips, "TCP BBR 拥塞控制已开启，无需重复写入 sysctl 参数。")
	}

	virt := strings.ToLower(strings.TrimSpace(kv["VIRT"]))
	recommendedEngine := "reinstall"
	if virt == "openvz" || virt == "lxc" {
		recommendedEngine = "osmutation"
		tips = append(tips, "检测到容器虚拟化（"+virt+"）：bin456789/reinstall 不支持 OpenVZ/LXC，已自动为您匹配 LloydAsp/OsMutation 容器替换方案。")
	} else if virt == "none" || virt == "" {
		tips = append(tips, "检测到当前为独立服务器或物理 PC（非虚拟机）：bin456789/reinstall 虽理论上支持，但若支持 IPMI 或 U 盘安装，官方不建议使用脚本重装。")
		tips = append(tips, hwMsg)
	} else {
		tips = append(tips, "虚拟化架构为 "+kv["VIRT"]+"："+hwMsg+"（基于官方 Cloud Image 云镜像重装）。")
	}

	if agentsSt != "" && agentsSt != "clean" {
		tips = append(tips, "检测到预装组件（"+agentsSt+"），如需净化系统可使用下方重装功能。")
	}

	return map[string]interface{}{
		"ok":                true,
		"latency":           latency.Round(time.Millisecond).String(),
		"os":                kv["OS"],
		"kernel":            kv["KERNEL"],
		"arch":              kv["ARCH"],
		"virt":              kv["VIRT"],
		"cpu":               kv["CPU"],
		"mem":               kv["MEM"],
		"disk":              kv["DISK"],
		"ramMB":             ramMB,
		"availDiskMB":       availDiskMB,
		"cloudImageReady":   hwOK,
		"recommendedEngine": recommendedEngine,
		"features":          features,
		"recommendations":   tips,
	}
}

// V10GenerateReinstallCommand 生成 bin456789/reinstall（云镜像）或 LloydAsp/OsMutation（OpenVZ/LXC）命令
func (a *App) V10GenerateReinstallCommand(req VPSReinstallRequest) map[string]interface{} {
	engine := strings.ToLower(strings.TrimSpace(req.Engine))
	if engine == "" {
		engine = "auto"
	}

	if engine == "osmutation" {
		cmd := strings.Join([]string{
			"# 适用于 OpenVZ / LXC 容器虚拟化（交互式替换根文件系统）",
			"wget -qO /root/OsMutation.sh https://raw.githubusercontent.com/LloydAsp/OsMutation/main/OsMutation.sh || curl -fsSL -o /root/OsMutation.sh https://raw.githubusercontent.com/LloydAsp/OsMutation/main/OsMutation.sh",
			"chmod +x /root/OsMutation.sh",
			"bash /root/OsMutation.sh",
		}, "\n")
		return map[string]interface{}{
			"ok":      true,
			"engine":  "osmutation",
			"command": cmd,
		}
	}

	allowedOS := map[string]bool{
		"debian": true, "ubuntu": true, "alpine": true,
		"rocky": true, "almalinux": true, "centos": true, "fedora": true,
	}
	osName := strings.ToLower(strings.TrimSpace(req.TargetOS))
	if !allowedOS[osName] {
		return map[string]interface{}{"ok": false, "message": "不支持的目标系统类型: " + req.TargetOS}
	}

	ver := strings.TrimSpace(req.OSVersion)
	if ver == "" {
		defaults := map[string]string{
			"debian": "12", "ubuntu": "24.04", "alpine": "3.20",
			"rocky": "9", "almalinux": "9", "centos": "9", "fedora": "40",
		}
		ver = defaults[osName]
	}
	if !regexp.MustCompile(`^[a-zA-Z0-9._-]+$`).MatchString(ver) {
		return map[string]interface{}{"ok": false, "message": "系统版本号格式非法"}
	}

	pass := req.NewPassword
	if strings.TrimSpace(pass) == "" {
		pass = req.Password
	}
	if strings.TrimSpace(pass) == "" {
		return map[string]interface{}{"ok": false, "message": "请设置重装后的 Root 密码（或先填写初始密码）"}
	}

	newPort := req.NewSSHPort
	if newPort <= 0 || newPort > 65535 {
		if req.Port > 0 && req.Port <= 65535 {
			newPort = req.Port
		} else {
			newPort = 22
		}
	}

	scriptURL := "https://raw.githubusercontent.com/bin456789/reinstall/main/reinstall.sh"
	if req.MirrorCN {
		scriptURL = "https://cnb.cool/bin456789/reinstall/-/git/raw/main/reinstall.sh"
	}

	cmds := []string{
		"# 基于官方 Cloud Image 云镜像安装（非传统 netboot 网络安装）",
		"# 最低硬件要求：256MB内存+1.5GB磁盘 或 512MB内存+1GB磁盘",
		fmt.Sprintf("curl -fsSL -O %s || wget -q -O reinstall.sh %s", scriptURL, scriptURL),
		"chmod +x reinstall.sh",
		fmt.Sprintf("bash reinstall.sh %s %s --password %s --ssh-port %d", osName, ver, shellSingleQuote(pass), newPort),
	}

	return map[string]interface{}{
		"ok":         true,
		"engine":     "reinstall",
		"command":    strings.Join(cmds, "\n"),
		"targetOS":   osName,
		"osVersion":  ver,
		"newSSHPort": newPort,
	}
}

// V10ExecuteVPSReinstall 执行前置环境门禁检查并部署重装引导
func (a *App) V10ExecuteVPSReinstall(req VPSReinstallRequest) string {
	// 1. 前置探测虚拟化类型、总内存与根分区可用磁盘空间
	preflightCmd := `sh -c '
VIRT=$(systemd-detect-virt 2>/dev/null || echo "none")
MEM_MB=$(awk "/^MemTotal:/ {printf \"%d\", \$2/1024}" /proc/meminfo 2>/dev/null || echo "0")
DISK_MB=$(df -Pm / 2>/dev/null | awk "NR==2 {print \$4}" || echo "0")
echo "VIRT=$VIRT"
echo "MEM_MB=$MEM_MB"
echo "DISK_MB=$DISK_MB"
'`
	preOut, _, err := runVPSCommand(req.Host, req.Port, req.User, req.Password, preflightCmd, 12*time.Second)
	if err != nil {
		return "[FAIL] 连接 VPS 进行前置校验失败: " + err.Error()
	}

	kv := map[string]string{}
	for _, line := range strings.Split(preOut, "\n") {
		if idx := strings.Index(line, "="); idx > 0 {
			kv[strings.TrimSpace(line[:idx])] = strings.TrimSpace(line[idx+1:])
		}
	}
	virt := strings.ToLower(kv["VIRT"])
	ramMB, _ := strconv.Atoi(kv["MEM_MB"])
	availDiskMB, _ := strconv.Atoi(kv["DISK_MB"])

	engine := strings.ToLower(strings.TrimSpace(req.Engine))
	if engine == "" || engine == "auto" {
		if virt == "openvz" || virt == "lxc" {
			engine = "osmutation"
		} else {
			engine = "reinstall"
		}
	}

	// 2. 分支 A：OpenVZ / LXC 容器走 LloydAsp/OsMutation
	if engine == "osmutation" || virt == "openvz" || virt == "lxc" {
		prepCmd := "wget -qO /root/OsMutation.sh https://raw.githubusercontent.com/LloydAsp/OsMutation/main/OsMutation.sh || curl -fsSL -o /root/OsMutation.sh https://raw.githubusercontent.com/LloydAsp/OsMutation/main/OsMutation.sh && chmod +x /root/OsMutation.sh"
		out, _, err := runVPSCommand(req.Host, req.Port, req.User, req.Password, prepCmd, 30*time.Second)
		if err != nil {
			return fmt.Sprintf("[FAIL] 下载 LloydAsp/OsMutation 失败: %v\n%s", err, out)
		}
		return fmt.Sprintf("[OK] 检测到容器架构（virt=%s），已自动为您切换为 LloydAsp/OsMutation 方案！\n"+
			"脚本已下载并赋权至远程主机：/root/OsMutation.sh\n"+
			"由于 OsMutation 需要在交互式终端中确认系统镜像版本，请使用 SSH 客户端登录后直接运行：\n\n"+
			"    bash /root/OsMutation.sh\n\n"+
			"（项目参考: https://github.com/LloydAsp/OsMutation）", virt)
	}

	// 3. 分支 B：KVM/Xen/VM/独服走 bin456789/reinstall（云镜像重装）
	hwOK, hwMsg := checkCloudImageHardware(ramMB, availDiskMB)
	if !hwOK {
		return "[FAIL] 已中止重装：" + hwMsg
	}

	req.Engine = "reinstall"
	gen := a.V10GenerateReinstallCommand(req)
	if ok, _ := gen["ok"].(bool); !ok {
		msg, _ := gen["message"].(string)
		return "[FAIL] " + msg
	}

	installCmd, _ := gen["command"].(string)
	out, _, err := runVPSCommand(req.Host, req.Port, req.User, req.Password, installCmd, 90*time.Second)
	if err != nil {
		return fmt.Sprintf("[FAIL] 云镜像引导初始化失败: %v\n%s", err, out)
	}

	_, _, _ = runVPSCommand(req.Host, req.Port, req.User, req.Password, "nohup sh -c 'sleep 3 && reboot' >/dev/null 2>&1 &", 8*time.Second)

	newPort, _ := gen["newSSHPort"].(int)
	bareMetalNote := ""
	if virt == "none" || virt == "" {
		bareMetalNote = "\n- 物理机提示: 当前为独立服务器/PC，若后续出现引导异常，请通过 IPMI 或 U 盘介入恢复。"
	}
	return fmt.Sprintf("[OK] 云镜像重装引导已配置完成，VPS 正在重启并进入全自动安装！\n- 硬件检查: %s\n- 目标系统: %s %s（Cloud Image）\n- 安装后 SSH 端口: %d%s\n- 预计耗时: 3 ~ 8 分钟（完成后请使用新密码和端口重新连接）\n\n--- 脚本输出摘要 ---\n%s",
		hwMsg, gen["targetOS"], gen["osVersion"], newPort, bareMetalNote, strings.TrimSpace(out))
}
