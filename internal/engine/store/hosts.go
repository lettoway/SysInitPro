package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

type SavedHost struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Role     string `json:"role"` // "pve" | "vps" | "openwrt"
	Host     string `json:"host"`
	Port     string `json:"port"`
	User     string `json:"user"`
	Password string `json:"password"`
}

const hostVaultKey = "encrypted_host_inventory_v1"

func ListHosts() ([]SavedHost, error) {
	raw := LoadSecret(hostVaultKey)
	if strings.TrimSpace(raw) == "" {
		return []SavedHost{}, nil
	}
	var list []SavedHost
	if err := json.Unmarshal([]byte(raw), &list); err != nil {
		return []SavedHost{}, err
	}
	return list, nil
}

func SaveHost(h SavedHost) ([]SavedHost, error) {
	list, _ := ListHosts()
	h.Name = strings.TrimSpace(h.Name)
	h.Host = strings.TrimSpace(h.Host)
	h.Port = strings.TrimSpace(h.Port)
	h.User = strings.TrimSpace(h.User)
	if h.Port == "" {
		h.Port = "22"
	}
	if h.User == "" {
		h.User = "root"
	}
	if h.Name == "" {
		h.Name = h.Host
	}
	if h.ID == "" {
		h.ID = fmt.Sprintf("host_%d", time.Now().UnixNano())
	}

	updated := false
	for i := range list {
		if list[i].ID == h.ID {
			list[i] = h
			updated = true
			break
		}
	}
	if !updated {
		list = append(list, h)
	}

	b, err := json.Marshal(list)
	if err != nil {
		return nil, err
	}
	if err := SaveSecret(hostVaultKey, string(b)); err != nil {
		return nil, err
	}
	return list, nil
}

func DeleteHost(id string) ([]SavedHost, error) {
	list, _ := ListHosts()
	var next []SavedHost
	for _, item := range list {
		if item.ID != id {
			next = append(next, item)
		}
	}
	if next == nil {
		next = []SavedHost{}
	}
	b, err := json.Marshal(next)
	if err != nil {
		return nil, err
	}
	if err := SaveSecret(hostVaultKey, string(b)); err != nil {
		return nil, err
	}
	return next, nil
}
