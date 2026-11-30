package main

import (
	"strings"
	"testing"
)

func TestCheckCloudImageHardware(t *testing.T) {
	if ok, _ := checkCloudImageHardware(256, 1536); !ok {
		t.Fatalf("expected 256MB RAM + 1536MB Disk to pass")
	}
	if ok, _ := checkCloudImageHardware(512, 1024); !ok {
		t.Fatalf("expected 512MB RAM + 1024MB Disk to pass")
	}
	if ok, _ := checkCloudImageHardware(256, 1024); ok {
		t.Fatalf("expected 256MB RAM + 1024MB Disk to fail")
	}
	if ok, _ := checkCloudImageHardware(128, 2048); ok {
		t.Fatalf("expected 128MB RAM + 2048MB Disk to fail")
	}
}

func TestGenerateReinstallCommand(t *testing.T) {
	a := &App{}
	res := a.V10GenerateReinstallCommand(VPSReinstallRequest{
		Host:        "1.2.3.4",
		Port:        22,
		User:        "root",
		Engine:      "reinstall",
		TargetOS:    "debian",
		OSVersion:   "12",
		NewPassword: "Pass'123$word",
		NewSSHPort:  22022,
		MirrorCN:    true,
	})
	if ok, _ := res["ok"].(bool); !ok {
		t.Fatalf("expected ok=true, got %+v", res)
	}
	cmd, _ := res["command"].(string)
	if !strings.Contains(cmd, "cnb.cool/bin456789/reinstall") {
		t.Fatalf("expected CN mirror URL in command: %s", cmd)
	}
	if !strings.Contains(cmd, "debian 12 --password 'Pass'\\''123$word' --ssh-port 22022") {
		t.Fatalf("unexpected escaped command: %s", cmd)
	}

	osm := a.V10GenerateReinstallCommand(VPSReinstallRequest{
		Engine: "osmutation",
	})
	osmCmd, _ := osm["command"].(string)
	if !strings.Contains(osmCmd, "LloydAsp/OsMutation") {
		t.Fatalf("expected OsMutation command, got: %s", osmCmd)
	}
}
