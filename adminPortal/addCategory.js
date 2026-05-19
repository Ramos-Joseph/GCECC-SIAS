(function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var form = document.getElementById('addCategoryForm');
  var msg = document.getElementById('addCategoryMsg');
  var cancelBtn = document.getElementById('categoryCancelBtn');
  var modalOverlay = document.querySelector('[data-category-cancel]');

  function goToInventory() {
    window.location.href = 'inventory.html';
  }

  function saveCategory() {
    var name = document.getElementById('categoryNameInput').value.trim();
    if (!name) {
      msg.textContent = 'Please enter a name for this category.';
      return;
    }

    window.GCECCApi.request('/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: name,
        description: document.getElementById('categoryDescInput').value.trim(),
      }),
    }).then(function () {
      window.location.href = 'inventory.html';
    }).catch(function (err) {
      msg.textContent = (err && err.message) || 'We could not save this category. Please try again.';
    });
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', goToInventory);
  }

  if (modalOverlay) {
    modalOverlay.addEventListener('click', goToInventory);
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') goToInventory();
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    saveCategory();
  });
})();
