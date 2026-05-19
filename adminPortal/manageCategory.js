(function () {
  if (!window.GCECCApi.getToken()) {
    window.location.replace('../loginPage/loginPage.html');
    return;
  }

  var categoryId = new URLSearchParams(window.location.search).get('id');
  var form = document.getElementById('manage-category-form');
  var msg = document.getElementById('manage-message');
  var nameInput = document.getElementById('category-name');
  var deleteBtn = document.getElementById('delete-category-btn');

  var state = {
    category: null,
    items: [],
  };

  async function loadPage() {
    if (!categoryId) {
      msg.textContent = 'Missing category id.';
      return;
    }
    try {
      var results = await Promise.all([
        window.GCECCApi.request('/categories'),
        window.GCECCApi.request('/inventory').catch(function () { return []; }),
      ]);
      var categories = results[0];
      state.items = results[1];
      state.category = categories.find(function (row) { return row._id === categoryId; }) || null;
      if (!state.category) {
        msg.textContent = 'Category not found.';
        return;
      }
      nameInput.value = state.category.name || '';
      if (window.GCECCSelection) {
        window.GCECCSelection.set({
          selectedCategoryId: String(state.category._id || ''),
          selectedCategoryName: String(state.category.name || ''),
        });
      }
    } catch (err) {
      msg.textContent = err.message || 'Failed to load category.';
    }
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!state.category) return;
    try {
      var name = nameInput.value.trim();
      if (!name) {
        msg.textContent = 'Please enter a category name.';
        return;
      }
      await window.GCECCApi.request('/categories/' + state.category._id, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name,
        }),
      });
      window.location.replace('inventory.html');
    } catch (err) {
      msg.textContent = err.message || 'Failed to save category changes.';
    }
  });

  deleteBtn.addEventListener('click', async function () {
    if (!state.category) return;
    var categoryName = String(state.category.name || '').trim().toLowerCase();
    var affectedItems = state.items.filter(function (item) {
      return String(item.category || '').trim().toLowerCase() === categoryName;
    }).length;
    var confirmText = 'This will remove the category label from ' + affectedItems + ' items. Continue?';
    if (window.showModal) {
      window.showModal({
        title: 'Delete Category?',
        confirmText: 'Delete',
        cancelText: 'Cancel',
        tone: 'danger',
        onConfirm: function () {
          (async function () {
            try {
              await window.GCECCApi.request('/categories/' + state.category._id, { method: 'DELETE' });
              window.location.replace('inventory.html');
            } catch (err) {
              msg.textContent = err.message || 'Failed to delete category.';
            }
          })();
        },
      });
    }
  });

  loadPage();
})();
