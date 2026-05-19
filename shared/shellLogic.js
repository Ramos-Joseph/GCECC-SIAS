(function () {
  function q(id) { return document.getElementById(id); }

  function closeAll() {
    var a = q('notif-popover');
    var b = q('profile-popover');
    if (a) a.classList.remove('is-open');
    if (b) b.classList.remove('is-open');
  }

  function wirePopover(toggleId, popoverId) {
    var t = q(toggleId);
    var p = q(popoverId);
    if (!t || !p) return;
    t.addEventListener('click', function (e) {
      e.stopPropagation();
      var isOpen = p.classList.contains('is-open');
      closeAll();
      if (!isOpen) p.classList.add('is-open');
    });
  }

  function renderNotifications(listId, items) {
    var list = q(listId);
    if (!list) return;
    list.innerHTML = (items || []).map(function (x) { return '<li>' + x + '</li>'; }).join('');
    if (!items || !items.length) list.innerHTML = '<li>No notifications.</li>';
  }

  function collectAdminNotifications(inventory, appointments) {
    var notes = [];
    (inventory || []).forEach(function (item) {
      if (item.status === 'lowstock' || item.status === 'nostock') {
        notes.push('Low stock: ' + item.name + ' (' + item.quantity + ' left)');
      }
    });
    (appointments || []).forEach(function (a) {
      if (a.status === 'pending') notes.push('Pending appointment: ' + a.orderId + ' on ' + a.date);
    });
    return notes.slice(0, 12);
  }

  window.GCECCShell = {
    wire: function () {
      wirePopover('notif-toggle', 'notif-popover');
      wirePopover('profile-toggle', 'profile-popover');
      document.addEventListener('click', closeAll);
    },
    renderNotifications: renderNotifications,
    collectAdminNotifications: collectAdminNotifications,
  };
})();
