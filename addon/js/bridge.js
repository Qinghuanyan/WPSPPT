// bridge.js — WPS 演示加载项 ↔ 本机提词悬浮窗
//
// 关键约束：加载项是 file:// 页面，CEF 会把 XHR/fetch 到 http://127.0.0.1 的请求
// 当作跨源请求挡掉（无 CORS 响应头）。所以这里走两条不受 CORS 限制的通道：
//   ① JSONP（<script>）用于探测端口、读状态
//   ② 图片信标（<img>）用于推送事件
// 大载荷（未保存文稿的备注）才用 XHR，失败也不影响翻页同步。

var TP = {
    // 端口自愈：38911 起连续 21 个，够覆盖端口的顺延范围
    PORTS: (function () {
        var a = [];
        for (var p = 38911; p <= 38931; p++) a.push(p);
        return a;
    })(),
    base: '',
    info: null,
    active: false,
    registered: false,
    deckPath: '',
    total: 0,
    lastIndex: 0,
    lastSent: -1,
    lastError: '',
    lastPingAt: 0
};

/* ---------------- 基础 ---------------- */

function tpApp() {
    try { if (window.Application) return window.Application; } catch (e) { }
    try { if (window.wps && window.wps.WpsApplication) return window.wps.WpsApplication(); } catch (e) { }
    return null;
}

function tpGetUrlPath() {
    var e = document.location.toString();
    if (e.indexOf('/') !== -1) e = e.substring(0, e.lastIndexOf('/'));
    return decodeURI(e);
}

/* JSONP：读 JSON 响应（不受 CORS 限制） */
function tpJsonp(base, cb, timeoutMs) {
    var finished = false;
    var name = '__tpPong' + Math.floor(Math.random() * 1e9);
    var timer = setTimeout(function () {
        if (finished) return;
        finished = true;
        try { delete window[name]; } catch (e) { }
        cb(null);
    }, timeoutMs || 900);

    window[name] = function (data) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try { delete window[name]; } catch (e) { }
        cb(data);
    };

    try {
        var s = document.createElement('script');
        s.src = base + '/ping.js?cb=' + name + '&_=' + Date.now();
        s.onerror = function () {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            try { delete window[name]; } catch (e) { }
            cb(null);
        };
        (document.head || document.documentElement).appendChild(s);
    } catch (e) {
        finished = true;
        cb(null);
    }
}

/* 发事件：小载荷用图片信标，大载荷用 XHR */
function tpPost(obj) {
    if (!TP.base) return false;
    // 连续 3 次发送失败就丢掉端口缓存，下次事件重新扫
    TP.failCount = (TP.failCount || 0);
    if (TP.failCount >= 3) {
        tpForgetBase();
        TP.failCount = 0;
        return false;
    }
    var s = JSON.stringify(obj);
    if (s.length > 1200) {
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', TP.base + '/event', true);
            try { xhr.setRequestHeader('Content-Type', 'text/plain'); } catch (e) { }
            xhr.send(s);
            return true;
        } catch (e) { /* 落到信标 */ }
    }
    try {
        var img = new Image();
        img.onload = function () { TP.failCount = 0; };
        img.onerror = function () { TP.failCount = (TP.failCount || 0) + 1; };
        img.src = TP.base + '/event?j=' + encodeURIComponent(s) + '&_=' + Date.now();
        return true;
    } catch (e) {
        TP.lastError = 'beacon: ' + e.message;
        TP.failCount = (TP.failCount || 0) + 1;
        return false;
    }
}

/* 异步探测端口：先试上次成功的端口，再按范围扫；成功后记住它 */
function tpDiscover(cb) {
    var order = TP.PORTS.slice();
    var cached = 0;
    try { cached = parseInt(localStorage.getItem('tp.port') || '0', 10) || 0; } catch (e) { }
    if (cached && order.indexOf(cached) >= 0) {
        order.splice(order.indexOf(cached), 1);
        order.unshift(cached);
    }
    var i = 0;
    (function next() {
        if (i >= order.length) {
            TP.base = '';
            TP.info = null;
            cb(false);
            return;
        }
        var port = order[i++];
        var base = 'http://127.0.0.1:' + port;
        tpJsonp(base, function (d) {
            if (d && d.ok) {
                TP.base = base;
                TP.info = d;
                TP.lastPingAt = Date.now();
                try { localStorage.setItem('tp.port', String(port)); } catch (e) { }
                cb(true);
            } else {
                next();
            }
        });
    })();
}

/* 推事件失败时调用：清掉缓存端口，下次事件会重新扫 */
function tpForgetBase() {
    TP.base = '';
    TP.info = null;
    try { localStorage.removeItem('tp.port'); } catch (e) { }
}

/* ---------------- 取放映状态 ---------------- */

function tpDeckPath() {
    try {
        var p = tpApp().ActivePresentation;
        return String(p.FullName || p.Path || '');
    } catch (e) { return ''; }
}

function tpTotal() {
    try { return Number(tpApp().ActivePresentation.Slides.Count) || 0; } catch (e) { return 0; }
}

function tpIndexFromWin(win) {
    try { if (win && win.View && win.View.Slide) return Number(win.View.Slide.SlideIndex) || 0; } catch (e) { }
    try {
        var ws = tpApp().SlideShowWindows;
        if (ws && ws.Count > 0) return Number(ws.Item(1).View.Slide.SlideIndex) || 0;
    } catch (e) { }
    try { return Number(tpApp().ActivePresentation.SlideShowWindow.View.Slide.SlideIndex) || 0; } catch (e) { }
    return 0;
}

function tpNotes(idx) {
    try {
        var s = tpApp().ActivePresentation.Slides.Item(idx);
        var shapes = s.NotesPage.Shapes;
        var chunks = [];
        for (var i = 1; i <= shapes.Count; i++) {
            try {
                var t = shapes.Item(i).TextFrame.TextRange.Text;
                if (t && String(t).replace(/\s/g, '').length) chunks.push(String(t));
            } catch (e) { /* 图片占位符 */ }
        }
        var lines = chunks.join('\n').split(/\r?\n/).filter(function (l) {
            return l.trim().length && !/^\d{1,4}$/.test(l.trim());
        });
        return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    } catch (e) { return ''; }
}

/* ---------------- 推送 ---------------- */

function tpPushIndex(win, force) {
    if (!TP.active) return;
    var idx = tpIndexFromWin(win);
    if (!idx) return;
    TP.lastIndex = idx;
    if (!force && idx === TP.lastSent) return;
    TP.lastSent = idx;
    var payload = { type: 'slide', index: idx, total: TP.total || tpTotal() };
    if (!TP.deckPath) {
        var n = tpNotes(idx);
        if (n) payload.notes = n;
    }
    tpPost(payload);
    tpPaneTick();
}

/* ---------------- 事件订阅 ---------------- */

function tpOnBegin(win) { try { TP.active = true; tpPushIndex(win, true); } catch (e) { } }
function tpOnNext(win) { try { tpPushIndex(win, false); } catch (e) { } }
function tpOnPrev(win) { try { tpPushIndex(win, false); } catch (e) { } }
function tpOnEnd() { try { TP.lastSent = -1; tpPost({ type: 'end' }); } catch (e) { } }
function tpOnOpen() {
    try {
        if (!TP.active) return;
        TP.deckPath = tpDeckPath();
        TP.total = tpTotal();
        tpPost({ type: 'open', path: TP.deckPath });
    } catch (e) { }
}

function tpRegister() {
    if (TP.registered) return true;
    var app = tpApp();
    if (!app || !app.ApiEvent) { TP.lastError = 'no ApiEvent'; return false; }
    var E = app.ApiEvent;
    var names = ['SlideShowBegin', 'SlideShowNextSlide', 'SlideShowOnNext', 'SlideShowOnPrevious', 'SlideShowNextClick', 'SlideShowEnd', 'PresentationOpen', 'AfterPresentationOpen'];
    var fns = [tpOnBegin, tpOnNext, tpOnNext, tpOnPrev, tpOnNext, tpOnEnd, tpOnOpen, tpOnOpen];
    var ok = 0;
    for (var i = 0; i < names.length; i++) {
        try { E.AddApiEventListener(names[i], fns[i]); ok++; } catch (e) { /* 个别事件不支持就跳过 */ }
    }
    TP.registered = ok > 0;
    return TP.registered;
}

function tpUnregister() {
    var app = tpApp();
    if (!app || !app.ApiEvent) return;
    var names = ['SlideShowBegin', 'SlideShowNextSlide', 'SlideShowOnNext', 'SlideShowOnPrevious', 'SlideShowNextClick', 'SlideShowEnd', 'PresentationOpen', 'AfterPresentationOpen'];
    for (var i = 0; i < names.length; i++) {
        try { app.ApiEvent.RemoveApiEventListener(names[i]); } catch (e) { }
    }
    TP.registered = false;
}

/* ---------------- 启停 ---------------- */

function tpStart(silent, cb) {
    TP.lastError = '';
    tpDiscover(function (ok) {
        if (!ok) {
            TP.lastError = 'overlay-not-running';
            if (!silent) {
                alert('没连上提词悬浮窗。\n\n请先启动：\nD:\\Github\\WPSPPT\\dist\\win-unpacked\\WPS提词器.exe\n（开发态：tools\\start.bat）\n\n它监听 127.0.0.1:38911。');
            }
            tpPaneTick();
            if (cb) cb(false);
            return;
        }
        TP.deckPath = tpDeckPath();
        TP.total = tpTotal();
        TP.active = true;
        TP.lastSent = -1;
        tpPost({ type: 'start', path: TP.deckPath, total: TP.total });
        tpRegister();
        tpPushIndex(null, true);
        try { window.Application.PluginStorage.setItem('tpActive', '1'); } catch (e) { }
        tpPaneTick();
        if (cb) cb(true);
    });
}

function tpStop(silent) {
    TP.active = false;
    tpUnregister();
    tpPost({ type: 'end' });
    try { window.Application.PluginStorage.setItem('tpActive', '0'); } catch (e) { }
    tpPaneTick();
    return true;
}

function tpAutoStart() {
    var auto = '1';
    try { auto = window.Application.PluginStorage.getItem('tpAuto') || '1'; } catch (e) { }
    if (auto === '0') return;
    tpStart(true, null);
}

/* ---------------- 状态 ---------------- */

function tpStatusLines() {
    var lines = [];
    lines.push('悬浮窗：' + (TP.base ? '已连接 ' + TP.base : '未连接（先启动 WPS提词器.exe）'));
    lines.push('同步：' + (TP.active ? '已开启' : '未开启'));
    lines.push('事件订阅：' + (TP.registered ? '成功' : '未注册'));
    try {
        var app = tpApp();
        var p = app.ActivePresentation;
        lines.push('当前文稿：' + (p ? p.Name : '—'));
        lines.push('总页数：' + (p ? p.Slides.Count : '—'));
    } catch (e) { }
    lines.push('当前页：' + (TP.lastIndex || '—'));
    if (TP.info) lines.push('悬浮窗版本：' + TP.info.version + ' / 端口 ' + TP.info.port);
    if (TP.lastError) lines.push('最近错误：' + TP.lastError);
    return lines;
}

function tpPaneTick() {
    try { if (window.__tpPane) window.__tpPane(TP); } catch (e) { }
}
