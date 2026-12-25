// winproc.js: PID, PPID and priority of charmap.exe
// cscript //nologo winproc.js        show
// cscript //nologo winproc.js low    set BelowNormal, then show
var wmi = GetObject("winmgmts:");

function each(query, action) {
    var e = new Enumerator(wmi.ExecQuery(query));
    for (; !e.atEnd(); e.moveNext()) action(e.item());
}

function nameOf(pid) {
    var name = "not running";
    each("SELECT * FROM Win32_Process WHERE ProcessId=" + pid,
         function (p) { name = p.Name; });
    return name;
}

var target = "SELECT * FROM Win32_Process WHERE Name='charmap.exe'";

if (WScript.Arguments.length > 0 && WScript.Arguments.Item(0) == "low") {
    each(target, function (p) { p.SetPriority(16384); });
}

each(target, function (p) {
    WScript.Echo("PID=" + p.ProcessId +
                 "  PPID=" + p.ParentProcessId + " (" + nameOf(p.ParentProcessId) + ")" +
                 "  Priority=" + p.Priority);
});
