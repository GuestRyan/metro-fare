package main

import (
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"runtime"
	"strings"

	"github.com/egoist/mygo"
)

const (
	appName    = "里程票价查询"
	appTitle   = "城市轨道交通票价查询软件"
	appVersion = "1.2.0"
)

// AppInfo describes the running native application shell.
type AppInfo struct {
	Name     string `json:"name"`
	Version  string `json:"version"`
	Runtime  string `json:"runtime"`
	Platform string `json:"platform"`
	Arch     string `json:"arch"`
}

// AppService exposes safe host operations to the frontend via mygo.Bind.
type AppService struct{}

// Info returns metadata about the app and runtime environment.
func (AppService) Info() AppInfo {
	version := mygo.App.Version()
	if version == "" {
		version = appVersion
	}
	return AppInfo{
		Name:     appName,
		Version:  version,
		Runtime:  "mygo",
		Platform: runtime.GOOS,
		Arch:     runtime.GOARCH,
	}
}

// OpenExternal validates rawURL and opens it with the system default browser.
func (AppService) OpenExternal(rawURL string) error {
	clean, err := validateExternalURL(rawURL)
	if err != nil {
		return err
	}
	return mygo.Shell.OpenExternal(clean)
}

// validateExternalURL permits only absolute http:// or https:// URLs with a host.
func validateExternalURL(rawURL string) (string, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", errors.New("external URL must not be empty")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid external URL: %w", err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", fmt.Errorf("unsupported external URL scheme %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return "", errors.New("external URL must include a host")
	}
	return parsed.String(), nil
}

// isAllowedAppURL reports whether rawURL belongs to the bundled app frontend
// (or the configured dev server origin during mygo dev).
func isAllowedAppURL(rawURL string) bool {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" || strings.HasPrefix(trimmed, "/") || strings.HasPrefix(trimmed, "#") {
		return true
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Host)
	if scheme == "mygo" && host == "localhost" {
		return true
	}
	if scheme == "http" && host == "mygo.localhost" {
		return true
	}
	if mygo.IsDev() {
		if devURL := strings.TrimSpace(os.Getenv("MYGO_DEV_URL")); devURL != "" {
			if devParsed, err := url.Parse(devURL); err == nil &&
				strings.EqualFold(parsed.Scheme, devParsed.Scheme) &&
				strings.EqualFold(parsed.Host, devParsed.Host) {
				return true
			}
		}
	}
	return false
}

func main() {
	app := mygo.App
	app.SetName(appName)
	mygo.Bind(AppService{})

	app.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{
			Title:           appTitle,
			URL:             "/",
			Width:           1360,
			Height:          900,
			MinWidth:        390,
			MinHeight:       600,
			BackgroundColor: "#0b0f17",
		})

		page := win.Page()
		page.OnWillNavigate(func(e *mygo.NavigateEvent) {
			if !isAllowedAppURL(e.URL) {
				e.PreventDefault()
			}
		})
		page.SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
			if req.UserInitiated {
				if clean, err := validateExternalURL(req.URL); err == nil {
					_ = mygo.Shell.OpenExternal(clean)
				}
			}
			return nil
		})
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

