// ribbon.js — WPS 演示加载项入口（ribbon.xml 的 onLoad / onAction 回调）

function OnAddinLoad(ribbonUI) {
    try {
        if (typeof (window.Application.ribbonUI) != "object") {
            window.Application.ribbonUI = ribbonUI;
        }
        window.Application.PluginStorage.setItem("WpsTeleprompterVersion", "1.0.0");
    } catch (e) { }

    // 启动后自动接一次（悬浮窗没开就静默跳过；点按钮时才提示）
    setTimeout(function () { try { tpAutoStart(); } catch (e) { } }, 1500);
    return true;
}

function OnAction(control) {
    var id = control.Id;
    switch (id) {
        case "btnTpStart":
            tpStart(false, function (ok) {
                if (ok) {
                    alert("提词已启动。\n\n放映（F5）后自动跟随翻页。\n老板键 Ctrl+Alt+H 隐藏/显示；穿透 Ctrl+Alt+T。");
                }
            });
            break;

        case "btnTpStop":
            tpStop(true);
            alert("提词已停止（悬浮窗还在，可手动滚或切整篇）。");
            break;

        case "btnTpStatus":
            alert(tpStatusLines().join("\n"));
            break;

        case "btnTpShow":
            tpDiscover(function (ok) {
                if (!ok) { alert("悬浮窗没在运行。\n先启动 WPS提词器.exe，再点这里。"); return; }
                tpPost({ type: "show" });
            });
            break;

        case "btnTpThrough":
            tpDiscover(function (ok) {
                if (!ok) { alert("悬浮窗没在运行。"); return; }
                tpPost({ type: "through", on: true });
                alert("已切换鼠标穿透。\n穿透时悬浮窗不可点；用 Ctrl+Alt+T 或再点一次切回。");
            });
            break;

        case "btnTpPane":
            tpShowPane();
            break;

        default:
            break;
    }
    return true;
}

function tpShowPane() {
    try {
        var id = window.Application.PluginStorage.getItem("tp_pane_id");
        if (!id) {
            var pane = window.Application.CreateTaskPane(tpGetUrlPath() + "/ui/status.html");
            id = pane.ID;
            window.Application.PluginStorage.setItem("tp_pane_id", id);
            pane.Visible = true;
        } else {
            var p = window.Application.GetTaskPane(id);
            p.Visible = !p.Visible;
        }
        try {
            var pane2 = window.Application.GetTaskPane(window.Application.PluginStorage.getItem("tp_pane_id"));
            pane2.Width = 340;
            pane2.DockPosition = 2; // 右侧
        } catch (e) { }
    } catch (e) {
        alert("无法创建面板: " + e.message);
    }
}

function GetImage(control) {
    switch (control.Id) {
        case "btnTpStart": return "images/play.svg";
        case "btnTpStop": return "images/stop.svg";
        case "btnTpStatus": return "images/status.svg";
        case "btnTpShow": return "images/eye.svg";
        case "btnTpThrough": return "images/cursor.svg";
        case "btnTpPane": return "images/panel.svg";
        default: return "images/status.svg";
    }
}
