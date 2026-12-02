package openwrt

import (
	"SysInitPro/internal/models"
	"strings"
	"testing"
)

func TestCheckConflicts(t *testing.T) {
	warnings := CheckConflicts(models.FirmwareConfig{
		Branch:  "openwrt-24.10",
		Plugins: []string{"luci-app-passwall", "luci-app-openclash", "luci-app-turboacc"},
	})
	if len(warnings) < 2 {
		t.Fatalf("expected at least 2 conflict warnings, got %d", len(warnings))
	}
}

func TestEnrichPlugins(t *testing.T) {
	items := EnrichPlugins([]models.PluginItem{
		{ID: "luci-app-adguardhome", Feed: "kenzok8"},
	})
	if len(items) != 1 || items[0].Name != "AdGuard Home 去广告" {
		t.Fatalf("unexpected enriched plugin: %+v", items)
	}
}

func TestBuildBundleAutoResolveAndCustomFeeds(t *testing.T) {
	bundle := BuildBundle(models.FirmwareConfig{
		Target:      "x86/64",
		Branch:      "openwrt-23.05",
		Feeds:       []string{"official", "kenzok8"},
		Plugins:     []string{"luci-app-passwall"},
		CustomFeeds: []string{"src-git custom https://example.com/custom-feed.git"},
	})
	if !strings.Contains(bundle.DotConfig, "CONFIG_PACKAGE_dnsmasq-full=y") {
		t.Fatalf("expected dnsmasq-full auto-resolution in DotConfig")
	}
	if !strings.Contains(bundle.DiyPart1, "https://example.com/custom-feed.git") {
		t.Fatalf("expected custom feed injection in DiyPart1")
	}
	if !strings.Contains(bundle.DiyPart2, "SysInitPro-Dedupe") || !strings.Contains(bundle.DiyPart2, "packages_lang_golang") {
		t.Fatalf("expected LEDE deduplication and golang upgrade in DiyPart2")
	}
}
