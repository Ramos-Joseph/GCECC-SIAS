(function () {
  var KEY = 'gcecc_ias_state_v1';

  function seed() {
    return {
      currentUser: null,
      appointments: [],
      inventory: [],
      timeConfig: {
        workStart: '08:00',
        workEnd: '17:00',
        breakStart: '11:00',
        breakEnd: '13:00',
        slotMinutes: 30,
        dateOverrides: {}
      },
      initialized: false
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return seed();
      return Object.assign(seed(), JSON.parse(raw));
    } catch (e) {
      return seed();
    }
  }

  function save(state) {
    localStorage.setItem(KEY, JSON.stringify(state));
  }

  window.GCECCStore = {
    load: load,
    save: save,
    reset: function () { save(seed()); },
    KEY: KEY
  };
})();
