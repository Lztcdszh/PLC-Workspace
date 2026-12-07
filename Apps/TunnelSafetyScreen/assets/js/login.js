/* =========================================================
   登录页交互（纯前端演示，不请求真实接口）
   ========================================================= */
(function () {
  "use strict";

  var form = document.getElementById("loginForm");
  var userInput = document.getElementById("username");
  var pwdInput = document.getElementById("password");
  var errEl = document.getElementById("loginErr");
  var btn = document.getElementById("btnLogin");
  var remember = document.getElementById("remember");
  var qrPanel = document.getElementById("qrPanel");
  var linkQr = document.getElementById("linkQr");
  var togglePwd = document.getElementById("togglePwd");

  var KEY_USER = "ts_remember_user";

  /* 恢复记住的账号 */
  try {
    var saved = localStorage.getItem(KEY_USER);
    if (saved) {
      userInput.value = saved;
      remember.checked = true;
    }
  } catch (e) { /* 隐私模式忽略 */ }

  /* 密码可见性 */
  togglePwd.addEventListener("click", function () {
    var show = pwdInput.type === "password";
    pwdInput.type = show ? "text" : "password";
    togglePwd.setAttribute("aria-pressed", String(show));
    togglePwd.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
    pwdInput.focus();
  });

  /* 扫码登录浮层 */
  linkQr.addEventListener("click", function (e) {
    e.preventDefault();
    qrPanel.classList.add("is-open");
  });
  qrPanel.addEventListener("click", function () {
    qrPanel.classList.remove("is-open");
  });

  /* 输入即清错 */
  [userInput, pwdInput].forEach(function (el) {
    el.addEventListener("input", function () {
      errEl.textContent = "";
      el.closest(".field__box").style.borderColor = "";
    });
  });

  function fail(el, msg) {
    errEl.textContent = msg;
    if (el) {
      el.closest(".field__box").style.borderColor = "rgba(255,90,110,.85)";
      el.focus();
    }
    return false;
  }

  function validate() {
    var user = userInput.value.trim();
    var pwd = pwdInput.value;

    if (!user) return fail(userInput, "请输入用户名称");
    if (user.length < 2 || user.length > 13) return fail(userInput, "用户名称长度需为 2 ~ 13 个字符");
    if (!pwd) return fail(pwdInput, "请输入用户密码");
    if (pwd.length < 6 || pwd.length > 32) return fail(pwdInput, "用户密码长度需为 6 ~ 32 个字符");
    return true;
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (btn.disabled) return;
    if (!validate()) return;

    var user = userInput.value.trim();

    btn.disabled = true;
    btn.querySelector("span").textContent = "登录中...";

    /* 演示账号校验 */
    setTimeout(function () {
      var ok = user === "root" && pwdInput.value === "root@2025";
      if (!ok) {
        btn.disabled = false;
        btn.querySelector("span").textContent = "登 录";
        fail(pwdInput, "账号或密码错误，请使用演示账号 root / root@2025");
        return;
      }

      try {
        if (remember.checked) localStorage.setItem(KEY_USER, user);
        else localStorage.removeItem(KEY_USER);
        localStorage.setItem("ts_user", user);
        localStorage.setItem("ts_login_at", String(Date.now()));
      } catch (err) { /* 忽略 */ }

      btn.querySelector("span").textContent = "登录成功";
      setTimeout(function () {
        window.location.href = "index.html";
      }, 320);
    }, 620);
  });
})();
