(async function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  const navItems = document.querySelectorAll('.nav-item');
  const user = window.GCECCApi.getUser();
  const isAdmin = user.role === 'admin';
  const studentNameEl = document.getElementById('student-name');
  const studentRoleEl = document.getElementById('student-role');
  const studentNumberEl = document.getElementById('student-number');
  const studentAvatarEl = document.getElementById('student-avatar');
  const upcomingRoot = document.getElementById('dash-upcoming-root');
  const notifList = document.getElementById('dash-notifications');
  const clearNotificationsBtn = document.getElementById('dash-clear-notifications');
  const openOrderBtn = document.getElementById('book-appointment');
  const notificationDismissKey = user.studentNumber ? `gcecc.dashboard.notificationsDismissed.${user.studentNumber}` : 'gcecc.dashboard.notificationsDismissed';
  let currentUpcomingAppointment = null;

  navItems.forEach((item) => {
    item.addEventListener('click', function () {
      const action = this.dataset.action;
      const target = this.dataset.link;
      if (action === 'logout') {
        if (window.showModal) {
          window.showModal({
            title: 'Logout?',
            confirmText: 'Confirm',
            cancelText: 'Cancel',
            tone: 'logout',
            variant: 'logout',
            onConfirm: () => {
              window.GCECCApi.clearSession();
              window.location.href = '../loginPage/loginPage.html';
            },
          });
          return;
        }
        window.GCECCApi.clearSession();
        window.location.href = '../loginPage/loginPage.html';
        return;
      }
      if (target && target !== '#') window.location.href = target;
    });
  });
  const navOrder = document.querySelector('.nav-item[data-nav="order"]');
  const navAppointments = document.querySelector('.nav-item[data-nav="appointments"]');
  if (isAdmin) {
    if (navOrder) navOrder.dataset.link = '../adminPortal/inventory.html';
    if (navAppointments) navAppointments.dataset.link = '../adminPortal/appointments.html';
    if (openOrderBtn) openOrderBtn.textContent = '+ Order Management';
  } else if (openOrderBtn) {
    openOrderBtn.textContent = '+ Order';
  }

  if (openOrderBtn) {
    openOrderBtn.addEventListener('click', () => {
      window.location.href = isAdmin ? '../adminPortal/inventory.html' : '../studentPortal/placeOrder.html';
    });
  }

  if (clearNotificationsBtn) {
    clearNotificationsBtn.addEventListener('click', () => {
      if (!window.showModal) return;
      window.showModal({
        title: 'Clear Notifications?',
        confirmText: 'Clear',
        cancelText: 'Cancel',
        tone: 'danger',
        onConfirm: () => {
          if (currentUpcomingAppointment && currentUpcomingAppointment._id) {
            window.localStorage.setItem(notificationDismissKey, String(currentUpcomingAppointment._id));
          }
          renderNotifications([], true);
        },
      });
    });
  }

  const fullName = user.fullName || `${user.lastName || ''}, ${user.firstName || ''}`.replace(/^,\s*/, '').trim() || 'Student';
  studentNameEl.textContent = fullName;
  let displayRole;
  if (user.role === 'admin') {
    displayRole = 'Staff';
  } else if (user.role === 'student') {
    displayRole = 'Student';
  } else if (user.role) {
    displayRole = String(user.role).charAt(0).toUpperCase() + String(user.role).slice(1);
  } else {
    displayRole = 'Unknown';
  }
  studentRoleEl.textContent = displayRole;
  studentNumberEl.textContent = user.studentNumber || user.studentId || '-';
  studentAvatarEl.textContent = String(fullName).trim().charAt(0).toUpperCase() || 'S';

  function renderNotifications(notes, emptyOverride) {
    if (emptyOverride) {
      notifList.innerHTML = '<li class="dash-notif-empty">No new notifications.</li>';
      return;
    }
    if (!notes || !notes.length) {
      notifList.innerHTML = '<li class="dash-notif-empty">No new notifications.</li>';
      return;
    }
    notifList.innerHTML = notes.map((n) => `<li>${n}</li>`).join('');
  }

  try {
    const appts = await window.GCECCApi.request('/appointments');
    const sorted = appts.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const upcoming = sorted.find((x) => x.status === 'pending') || sorted[0];
    currentUpcomingAppointment = upcoming || null;

    const dismissedId = window.localStorage.getItem(notificationDismissKey);
    const notificationsHidden = dismissedId && currentUpcomingAppointment && String(dismissedId) === String(currentUpcomingAppointment._id);

    if (!upcoming) {
      upcomingRoot.innerHTML = '<section class="appointment-card appointment-card--empty"><header class="card-header"><h2>Appointment Overview</h2></header><div class="appointment-body"><p class="dash-empty-msg">No appointments scheduled.</p></div></section>';
      renderNotifications([]);
      return;
    }

    // Determine card title based on appointment date
    const today = new Date();
    const todayStr = today.getFullYear() + '-' + 
                     String(today.getMonth() + 1).padStart(2, '0') + '-' + 
                     String(today.getDate()).padStart(2, '0');
    const isToday = upcoming.date === todayStr;
    const cardTitle = isToday ? "Today's Schedule" : "Upcoming Appointment";

    const longDate = new Date(`${upcoming.date}T00:00:00`).toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });

    upcomingRoot.innerHTML = `<section class="appointment-note"><span class="note-icon">i</span><p>Your next schedule is on <strong>${longDate}</strong>, ${upcoming.timeRange}.</p></section>
      <section class="appointment-card">
        <header class="card-header"><h2>${cardTitle}</h2><button class="next-arrow" type="button" id="dash-view-all" aria-label="View all"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 6l6 6-6 6"></path></svg></button></header>
        <div class="appointment-body">
          <span class="date-icon"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2h2V2zm11 8H6v9h12v-9z"></path></svg></span>
          <div class="appointment-details">
            <p class="appointment-date"><strong>${longDate}</strong></p>
            <p class="appointment-time">${upcoming.timeRange || '-'}</p>
            <p class="appointment-room"><strong>${upcoming.itemSummary || '-'}</strong></p>
          </div>
        </div>
      </section>`;

    const detailsBtn = document.getElementById('dash-view-all');
    if (detailsBtn) {
      detailsBtn.addEventListener('click', () => {
        window.location.href = isAdmin ? '../adminPortal/appointments.html' : '../studentPortal/myAppointments.html';
      });
    }

    const notes = [
      `Order ${upcoming.orderId || '-'} is ${upcoming.status || 'pending'}.`,
      `Booked on ${upcoming.bookedOn || upcoming.date || '-'}.`,
    ];
    renderNotifications(notificationsHidden ? [] : notes);
  } catch (err) {
    upcomingRoot.innerHTML = '<section class="appointment-card appointment-card--empty"><header class="card-header"><h2>Appointment Overview</h2></header><div class="appointment-body"><p class="dash-empty-msg">Unable to load dashboard data.</p></div></section>';
    renderNotifications([]);
  }
})();
