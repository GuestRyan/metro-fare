package main

import (
	"testing"
)

func TestValidateExternalURL(t *testing.T) {
	allowed := []string{
		"https://www.bjsubway.com/support/ccgd/",
		"http://127.0.0.1:8080/test",
		"  https://example.com/a?b=1#c  ",
	}
	for _, raw := range allowed {
		if _, err := validateExternalURL(raw); err != nil {
			t.Errorf("validateExternalURL(%q) unexpected error: %v", raw, err)
		}
	}

	rejected := []string{
		"",
		"   ",
		"javascript:alert(1)",
		"JAVASCRIPT:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"file:///C:/Windows/win.ini",
		"ftp://example.com/file",
		"http://",
		"https://",
		"/relative/path",
		"mygo://localhost/",
	}
	for _, raw := range rejected {
		if got, err := validateExternalURL(raw); err == nil {
			t.Errorf("validateExternalURL(%q) = %q, want error", raw, got)
		}
	}
}

func TestIsAllowedAppURL(t *testing.T) {
	allowed := []string{
		"/",
		"/index.html",
		"#section",
		"mygo://localhost/",
		"mygo://localhost/index.html?x=1",
		"http://mygo.localhost/",
		"http://mygo.localhost/index.html",
	}
	for _, raw := range allowed {
		if !isAllowedAppURL(raw) {
			t.Errorf("isAllowedAppURL(%q) = false, want true", raw)
		}
	}

	rejected := []string{
		"https://example.com/",
		"http://example.com/",
		"javascript:alert(1)",
		"data:text/html,hi",
		"file:///etc/passwd",
		"mygo://evil.example/",
	}
	for _, raw := range rejected {
		if isAllowedAppURL(raw) {
			t.Errorf("isAllowedAppURL(%q) = true, want false", raw)
		}
	}
}

func TestAppServiceOpenExternalRejectsBadSchemes(t *testing.T) {
	svc := AppService{}
	if err := svc.OpenExternal("javascript:alert(1)"); err == nil {
		t.Error("expected OpenExternal to reject javascript: URL")
	}
	if err := svc.OpenExternal("file:///C:/Windows/win.ini"); err == nil {
		t.Error("expected OpenExternal to reject file: URL")
	}
}
