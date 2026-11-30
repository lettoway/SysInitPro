package main

import (
	"SysInitPro/internal/engine/store"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// --- 加密多主机资产簿 ---

func (a *App) V10ListHosts() ([]store.SavedHost, error) {
	return store.ListHosts()
}

func (a *App) V10SaveHost(h store.SavedHost) ([]store.SavedHost, error) {
	return store.SaveHost(h)
}

func (a *App) V10DeleteHost(id string) ([]store.SavedHost, error) {
	return store.DeleteHost(id)
}

// --- GitHub Actions 云编译进度与产物查询 ---

func (a *App) V10GetGitHubWorkflowRuns(repo, token string) map[string]interface{} {
	repo = strings.TrimSpace(repo)
	if repo == "" || !strings.Contains(repo, "/") {
		return map[string]interface{}{"ok": false, "message": "请先填写有效的 GitHub 仓库（格式: 用户名/仓库名）"}
	}
	tok := strings.TrimSpace(token)
	if tok == "" {
		tok = store.LoadSecret("ghToken")
	}

	client := &http.Client{Timeout: 10 * time.Second}
	ghGet := func(apiURL string) ([]byte, int, error) {
		req, err := http.NewRequest("GET", apiURL, nil)
		if err != nil {
			return nil, 0, err
		}
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("User-Agent", "SysInitPro-v11")
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, 0, err
		}
		defer resp.Body.Close()
		b, err := io.ReadAll(io.LimitReader(resp.Body, 1024*1024))
		return b, resp.StatusCode, err
	}

	body, code, err := ghGet(fmt.Sprintf("https://api.github.com/repos/%s/actions/runs?per_page=5", repo))
	if err != nil {
		return map[string]interface{}{"ok": false, "message": "请求 GitHub API 失败: " + err.Error()}
	}
	if code != 200 {
		return map[string]interface{}{"ok": false, "message": fmt.Sprintf("GitHub API 返回状态码 %d（私有仓库请填写 Token）", code)}
	}

	var parsed struct {
		WorkflowRuns []struct {
			ID         int64  `json:"id"`
			Name       string `json:"name"`
			Status     string `json:"status"`
			Conclusion string `json:"conclusion"`
			HTMLURL    string `json:"html_url"`
			CreatedAt  string `json:"created_at"`
			HeadBranch string `json:"head_branch"`
		} `json:"workflow_runs"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return map[string]interface{}{"ok": false, "message": "解析运行记录失败: " + err.Error()}
	}

	type runInfo struct {
		ID         int64  `json:"id"`
		Name       string `json:"name"`
		Status     string `json:"status"`
		Conclusion string `json:"conclusion"`
		HTMLURL    string `json:"htmlUrl"`
		CreatedAt  string `json:"createdAt"`
		HeadBranch string `json:"headBranch"`
	}
	var runs []runInfo
	for _, r := range parsed.WorkflowRuns {
		runs = append(runs, runInfo{
			ID:         r.ID,
			Name:       r.Name,
			Status:     r.Status,
			Conclusion: r.Conclusion,
			HTMLURL:    r.HTMLURL,
			CreatedAt:  r.CreatedAt,
			HeadBranch: r.HeadBranch,
		})
	}

	type artifactInfo struct {
		ID          int64  `json:"id"`
		Name        string `json:"name"`
		SizeInBytes int64  `json:"sizeInBytes"`
		DownloadURL string `json:"downloadUrl"`
	}
	var artifacts []artifactInfo
	if len(runs) > 0 && runs[0].Status == "completed" {
		artBody, artCode, artErr := ghGet(fmt.Sprintf("https://api.github.com/repos/%s/actions/runs/%d/artifacts", repo, runs[0].ID))
		if artErr == nil && artCode == 200 {
			var artParsed struct {
				Artifacts []struct {
					ID          int64  `json:"id"`
					Name        string `json:"name"`
					SizeInBytes int64  `json:"size_in_bytes"`
				} `json:"artifacts"`
			}
			if json.Unmarshal(artBody, &artParsed) == nil {
				for _, art := range artParsed.Artifacts {
					artifacts = append(artifacts, artifactInfo{
						ID:          art.ID,
						Name:        art.Name,
						SizeInBytes: art.SizeInBytes,
						DownloadURL: fmt.Sprintf("https://github.com/%s/actions/runs/%d", repo, runs[0].ID),
					})
				}
			}
		}
	}

	return map[string]interface{}{
		"ok":        true,
		"runs":      runs,
		"artifacts": artifacts,
	}
}
