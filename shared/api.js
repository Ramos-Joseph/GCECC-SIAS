(function () {
  function resolveApiBase() {
    var origin = window.location && window.location.origin;
    if (origin && origin !== 'null' && /^https?:/i.test(origin)) {
      return origin.replace(/\/$/, '') + '/api';
    }
    return 'http://localhost:4100/api';
  }

  var API_BASE = window.GCECC_API_BASE || resolveApiBase();
  var TOKEN_KEY = 'gcecc_ias_token';
  var USER_KEY = 'gcecc_ias_user';

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function setSession(token, user) {
    localStorage.setItem(TOKEN_KEY, token || '');
    localStorage.setItem(USER_KEY, JSON.stringify(user || {}));
  }

  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  function redirectToLogin() {
    var loginUrl = '/loginPage/loginPage.html?reason=expired';
    if (window.location && window.location.href !== loginUrl) {
      window.location.href = loginUrl;
    }
  }

  async function request(path, options) {
    var headers = Object.assign({ 'Content-Type': 'application/json' }, (options && options.headers) || {});
    var token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;

    var res = await fetch(API_BASE + path, Object.assign({}, options || {}, { headers: headers }));
    var body = await res.json().catch(function () { return {}; });
    if (res.status === 401) {
      clearSession();
      redirectToLogin();
      throw new Error(body.message || body.error || 'Session expired. Please log in again.');
    }
    if (!res.ok) throw new Error(body.message || body.error || 'Request failed');
    return body;
  }

  window.GCECCApi = {
    request: request,
    setSession: setSession,
    clearSession: clearSession,
    getToken: getToken,
    getUser: function () {
      try {
        return JSON.parse(localStorage.getItem(USER_KEY) || '{}');
      } catch (e) {
        return {};
      }
    },
  };
})();
