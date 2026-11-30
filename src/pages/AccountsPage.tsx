import React, { useMemo, useState } from 'react';
import {
  Search,
  UserPlus,
  Users,
  ShieldCheck,
  Ban,
  CheckCircle,
  X,
  Trash2,
  AlertTriangle,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  isBootstrapAdminEmail,
  SUPABASE_PROJECT_ID,
} from '../lib/supabase';
import { updateRowByColumn } from '../lib/db';
import { useAuth } from '../context/AuthContext';
import { RoleBadge } from '../components/ui/StatusBadge';
import { BulkAddAccountsModal } from '../components/accounts/BulkAddAccountsModal';
import { ROLE_SORT_ORDER, USER_ROLES, type UserProfile, type UserRole } from '../types';

interface AccountsPageProps {
  users: UserProfile[];
}

export function AccountsPage({ users }: AccountsPageProps) {
  const { userProfile, adminCreateAccount, adminDeleteAccount, adminUpdateUserPassword } =
    useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [nip, setNip] = useState('');
  const [role, setRole] = useState<UserRole>('Perawat Pelaksana');
  const [phone, setPhone] = useState('');
  const [specialization, setSpecialization] = useState('Perawat Hemodialisa');
  const [creating, setCreating] = useState(false);
  const [deleteTargetUid, setDeleteTargetUid] = useState<string | null>(null);
  const deleteTarget = useMemo(
    () => (deleteTargetUid ? users.find((u) => u.uid === deleteTargetUid) ?? null : null),
    [deleteTargetUid, users]
  );
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteErrorCode, setDeleteErrorCode] = useState<string | null>(null);
  const [passwordTargetUid, setPasswordTargetUid] = useState<string | null>(null);
  const passwordTarget = useMemo(
    () => (passwordTargetUid ? users.find((u) => u.uid === passwordTargetUid) ?? null : null),
    [passwordTargetUid, users]
  );
  const [newUserPassword, setNewUserPassword] = useState('');
  const [confirmUserPassword, setConfirmUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordErrorCode, setPasswordErrorCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return users
      .filter((u) => {
        if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
        if (searchTerm.trim()) {
          const q = searchTerm.toLowerCase();
          if (
            !u.fullName.toLowerCase().includes(q) &&
            !u.email.toLowerCase().includes(q) &&
            !u.nip.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const orderDiff = (ROLE_SORT_ORDER[a.role] ?? 99) - (ROLE_SORT_ORDER[b.role] ?? 99);
        if (orderDiff !== 0) return orderDiff;
        return a.fullName.localeCompare(b.fullName);
      });
  }, [users, roleFilter, searchTerm]);

  const handleChangeRole = async (target: UserProfile, nextRole: UserRole) => {
    setFeedback(null);
    const nowIso = new Date().toISOString();
    await Promise.all([
      updateRowByColumn('users', 'uid', target.uid, { role: nextRole, updated_at: nowIso }),
      updateRowByColumn('staff_directory', 'uid', target.uid, { role: nextRole, updated_at: nowIso }),
    ]);
    setFeedback(`Role ${target.fullName} berhasil diubah menjadi ${nextRole}.`);
  };

  const handleToggleActive = async (target: UserProfile) => {
    if (target.uid === userProfile?.uid) return;
    setFeedback(null);
    const nextActive = !target.isActive;
    const nowIso = new Date().toISOString();
    await Promise.all([
      updateRowByColumn('users', 'uid', target.uid, { is_active: nextActive, updated_at: nowIso }),
      updateRowByColumn('staff_directory', 'uid', target.uid, {
        is_active: nextActive,
        updated_at: nowIso,
      }),
    ]);
    setFeedback(
      `Akun ${target.fullName} telah ${nextActive ? 'diaktifkan kembali' : 'diblokir / dinonaktifkan'}.`
    );
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    if (password.length < 6) {
      setErrorMsg('Password minimal 6 karakter.');
      return;
    }

    setCreating(true);
    try {
      await adminCreateAccount({
        email,
        password,
        fullName,
        nip,
        role,
        phone,
        specialization,
      });
      setShowCreateModal(false);
      setEmail('');
      setPassword('');
      setFullName('');
      setNip('');
      setPhone('');
      setFeedback(`Akun Supabase Auth & profil untuk ${fullName} (${role}) berhasil dibuat.`);
    } catch (err: unknown) {
      const code = String((err as { code?: string })?.code || '').toLowerCase();
      const rawMsg = err instanceof Error ? err.message : 'Gagal membuat akun baru.';
      if (code === 'signup_disabled' || code === 'email_provider_disabled') {
        setErrorMsg(
          'Pembuatan akun Email/Password belum aktif di Supabase Dashboard (Authentication -> Providers -> Email).'
        );
      } else if (
        code === 'email_exists' ||
        code === 'user_already_exists' ||
        rawMsg.toLowerCase().includes('already')
      ) {
        setErrorMsg('Email tersebut sudah terdaftar di Supabase Authentication.');
      } else {
        setErrorMsg(rawMsg);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    setDeleteErrorCode(null);
    setFeedback(null);
    setDeleting(true);

    try {
      const result = await adminDeleteAccount(deleteTarget.uid);
      const deletedName = deleteTarget.fullName;
      const deletedEmail = deleteTarget.email;
      setDeleteTargetUid(null);
      setFeedback(
        result.authDeleted
          ? `Akun ${deletedName} (${deletedEmail}) berhasil dihapus permanen dari Data Akun & Supabase Authentication.`
          : `Profil ${deletedName} (${deletedEmail}) berhasil dihapus dari Data Akun (user sudah tidak terdaftar di Supabase Authentication).`
      );
    } catch (err: unknown) {
      const e = err as Error & { code?: string };
      setDeleteErrorCode(e.code || null);
      setDeleteError(e.message || 'Gagal menghapus akun pengguna.');
    } finally {
      setDeleting(false);
    }
  };

  const handleOpenPasswordModal = (target: UserProfile) => {
    setPasswordError(null);
    setPasswordErrorCode(null);
    setNewUserPassword('');
    setConfirmUserPassword('');
    setShowNewUserPassword(false);
    setPasswordTargetUid(target.uid);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    setPasswordError(null);
    setPasswordErrorCode(null);
    setFeedback(null);

    if (newUserPassword.length < 6 || newUserPassword.trim().length === 0) {
      setPasswordError('Password baru minimal 6 karakter.');
      return;
    }
    if (newUserPassword.length > 128) {
      setPasswordError('Password baru maksimal 128 karakter.');
      return;
    }
    if (newUserPassword !== confirmUserPassword) {
      setPasswordError('Konfirmasi password baru tidak sama.');
      return;
    }

    setUpdatingPassword(true);
    try {
      const targetName = passwordTarget.fullName;
      const targetEmail = passwordTarget.email;
      await adminUpdateUserPassword(passwordTarget.uid, newUserPassword);
      setPasswordTargetUid(null);
      setNewUserPassword('');
      setConfirmUserPassword('');
      setFeedback(
        `Password akun ${targetName} (${targetEmail}) berhasil diperbarui. Informasikan password baru tersebut kepada yang bersangkutan.`
      );
    } catch (err: unknown) {
      const errObj = err as Error & { code?: string };
      setPasswordErrorCode(errObj.code || null);
      setPasswordError(errObj.message || 'Gagal memperbarui password akun.');
    } finally {
      setUpdatingPassword(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Manajemen Akun & Hak Akses Staf
          </h2>
          <p className="text-xs text-slate-500">
            Kelola akun staf, atur peran (RBAC), reset password pengguna, serta aktivasi atau blokir akses.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setShowBulkModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600 bg-white px-4 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50"
          >
            <Users className="h-4 w-4" />
            Buat Banyak Akun
          </button>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
          >
            <UserPlus className="h-4 w-4" />
            Buat Akun Staf Baru
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-teal-800">
          {feedback}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Cari nama, NIP, atau email..."
            className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
        >
          <option value="ALL">Semua Role</option>
          {USER_ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="md:hidden divide-y divide-slate-100">
          {filtered.map((u) => {
            const isSelf = u.uid === userProfile?.uid;
            const isBootstrapAdmin = isBootstrapAdminEmail(u.email);
            return (
              <div key={u.uid} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">
                      {u.fullName} {isSelf && <span className="text-teal-700">(Anda)</span>}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{u.email}</p>
                    <p className="font-mono text-[11px] text-slate-500 mt-0.5">NIP: {u.nip}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <RoleBadge role={u.role} />
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        u.isActive
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                      }`}
                    >
                      {u.isActive ? 'Aktif' : 'Diblokir'}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Ubah Role
                  </label>
                  <select
                    aria-label={`Ubah role ${u.fullName}`}
                    value={u.role}
                    disabled={isSelf}
                    onChange={(e) => handleChangeRole(u, e.target.value as UserRole)}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-teal-600 focus:outline-none disabled:opacity-50"
                  >
                    {USER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSelf || isBootstrapAdmin}
                    onClick={() => handleOpenPasswordModal(u)}
                    className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-40"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Password
                  </button>
                  <button
                    type="button"
                    disabled={isSelf}
                    onClick={() => handleToggleActive(u)}
                    className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-semibold disabled:opacity-40 ${
                      u.isActive
                        ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    {u.isActive ? (
                      <>
                        <Ban className="h-3.5 w-3.5" />
                        Blokir
                      </>
                    ) : (
                      <>
                        <CheckCircle className="h-3.5 w-3.5" />
                        Aktifkan
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={isSelf || isBootstrapAdmin}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteErrorCode(null);
                      setDeleteTargetUid(u.uid);
                    }}
                    className="inline-flex min-h-[38px] min-w-[40px] items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                    aria-label={`Hapus ${u.fullName}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Nama & Email</th>
                <th className="px-4 py-3 font-semibold">NIP</th>
                <th className="px-4 py-3 font-semibold">Role Aktif</th>
                <th className="px-4 py-3 font-semibold">Ubah Role</th>
                <th className="px-4 py-3 font-semibold">Status Akun</th>
                <th className="px-4 py-3 font-semibold text-right">Aksi Akun</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((u) => {
                const isSelf = u.uid === userProfile?.uid;
                const isBootstrapAdmin = isBootstrapAdminEmail(u.email);
                return (
                  <tr key={u.uid} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {u.fullName} {isSelf && <span className="text-teal-700">(Anda)</span>}
                      </div>
                      <div className="text-[11px] text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">{u.nip}</td>
                    <td className="px-4 py-3">
                      <RoleBadge role={u.role} />
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Ubah role ${u.fullName}`}
                        value={u.role}
                        disabled={isSelf}
                        onChange={(e) => handleChangeRole(u, e.target.value as UserRole)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-teal-600 focus:outline-none disabled:opacity-50"
                      >
                        {USER_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${
                          u.isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-rose-200 bg-rose-50 text-rose-700'
                        }`}
                      >
                        {u.isActive ? (
                          <>
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Aktif
                          </>
                        ) : (
                          <>
                            <Ban className="h-3.5 w-3.5" />
                            Diblokir
                          </>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={isSelf || isBootstrapAdmin}
                          title={
                            isSelf
                              ? 'Ubah password akun sendiri di menu My Account'
                              : isBootstrapAdmin
                              ? 'Akun Administrator utama dilindungi'
                              : `Ubah password akun ${u.fullName}`
                          }
                          onClick={() => handleOpenPasswordModal(u)}
                          className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 disabled:opacity-40"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Password
                        </button>
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => handleToggleActive(u)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                            u.isActive
                              ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {u.isActive ? (
                            <>
                              <Ban className="h-3.5 w-3.5" />
                              Blokir
                            </>
                          ) : (
                            <>
                              <CheckCircle className="h-3.5 w-3.5" />
                              Aktifkan
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isSelf || isBootstrapAdmin}
                          title={
                            isSelf
                              ? 'Tidak dapat menghapus akun sendiri'
                              : isBootstrapAdmin
                              ? 'Akun Administrator utama dilindungi'
                              : `Hapus permanen akun ${u.fullName}`
                          }
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteErrorCode(null);
                            setDeleteTargetUid(u.uid);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Staff Account Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl my-8">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                Tambah Akun Staf Unit Hemodialisa
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateAccount} className="p-6 space-y-4 text-xs">
              {errorMsg && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-700 font-medium">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nama Lengkap & Gelar</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ns. Rina Marlina, S.Kep"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">NIP</label>
                  <input
                    type="text"
                    required
                    value={nip}
                    onChange={(e) => setNip(e.target.value)}
                    placeholder="199204122020122004"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email Login</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Password Awal</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Hak Akses (Role)</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  >
                    {USER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">No. HP</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Sertifikasi / Kompetensi</label>
                <input
                  type="text"
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  placeholder="Perawat Mahir Dialisis (Pelatihan HD)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-teal-600 px-5 py-2 font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                >
                  {creating ? 'Membuat Akun...' : 'Buat Akun Staf'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset User Password Modal */}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl my-8">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2 text-[#0B5A8E]">
                <KeyRound className="h-5 w-5" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  Ubah Password Akun Staf
                </h3>
              </div>
              <button
                type="button"
                disabled={updatingPassword}
                onClick={() => setPasswordTargetUid(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmResetPassword} className="p-6 space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                <div className="font-semibold text-slate-900 text-sm">{passwordTarget.fullName}</div>
                <div className="text-slate-600">{passwordTarget.email}</div>
                <div className="text-slate-500 font-mono">
                  NIP: {passwordTarget.nip} • Role: {passwordTarget.role}
                </div>
              </div>

              {passwordError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800 space-y-1.5">
                  <p className="font-semibold">
                    {passwordError}
                    {passwordErrorCode ? (
                      <span className="ml-1.5 font-mono text-[10px] opacity-80">
                        [{passwordErrorCode}]
                      </span>
                    ) : null}
                  </p>
                  {passwordErrorCode === 'SUPABASE_ADMIN_NOT_CONFIGURED' && (
                    <p className="text-[11px] text-rose-700">
                      Pastikan variabel <code className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</code>{' '}
                      sudah diatur pada Environment Variables server.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Password Baru</label>
                <div className="relative">
                  <input
                    type={showNewUserPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-10 text-sm focus:border-[#0B5A8E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewUserPassword((v) => !v)}
                    aria-label={showNewUserPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
                  >
                    {showNewUserPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Konfirmasi Password Baru
                </label>
                <input
                  type={showNewUserPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  value={confirmUserPassword}
                  onChange={(e) => setConfirmUserPassword(e.target.value)}
                  placeholder="Ketik ulang password baru"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0B5A8E] focus:outline-none"
                />
              </div>

              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900 leading-relaxed">
                Password akun akan langsung diperbarui. Setelah login dengan password sementara ini,
                anjurkan staf untuk menggantinya kembali melalui menu <strong>My Account</strong>.
              </div>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={updatingPassword}
                  onClick={() => setPasswordTargetUid(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B5A8E] px-4 py-2 font-semibold text-white hover:bg-[#094a75] disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {updatingPassword ? 'Menyimpan...' : 'Simpan Password Baru'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Account Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl my-8">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2 text-rose-700">
                <AlertTriangle className="h-5 w-5" />
                <h3 className="font-display text-base font-bold">
                  Hapus Akun Permanen
                </h3>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTargetUid(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Anda akan menghapus akun staf berikut secara permanen dari{' '}
                <strong className="text-slate-900">Data Akun (Supabase DB)</strong> dan{' '}
                <strong className="text-slate-900">Supabase Authentication</strong>:
              </p>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                <div className="font-semibold text-slate-900 text-sm">{deleteTarget.fullName}</div>
                <div className="text-slate-600">{deleteTarget.email}</div>
                <div className="text-slate-500 font-mono">
                  NIP: {deleteTarget.nip} • Role: {deleteTarget.role}
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-800 leading-relaxed">
                Pengguna tidak akan dapat login kembali dengan akun ini. Riwayat tindakan logbook
                dan laporan klinis yang pernah dibuat tetap tersimpan sebagai arsip unit HD.
              </div>

              {deleteError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-rose-800 space-y-2">
                  <p className="font-semibold">
                    {deleteError}
                    {deleteErrorCode ? (
                      <span className="ml-1.5 font-mono text-[10px] opacity-80">
                        [{deleteErrorCode}]
                      </span>
                    ) : null}
                  </p>
                  {deleteErrorCode === 'SUPABASE_ADMIN_NOT_CONFIGURED' && (
                    <ol className="list-decimal pl-4 space-y-1 text-[11px] text-rose-700">
                      <li>
                        Buka Supabase Dashboard project <strong>{SUPABASE_PROJECT_ID}</strong> &rarr;{' '}
                        <strong>Project Settings &rarr; API Keys</strong> lalu salin{' '}
                        <code className="font-mono font-semibold">service_role</code> key.
                      </li>
                      <li>
                        Tambahkan variabel <code className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</code>{' '}
                        (tanpa prefix <code className="font-mono">VITE_</code>) di Environment Variables server / Vercel.
                      </li>
                      <li>
                        Lakukan <strong>Redeploy</strong> agar variabel environment terbaca oleh Serverless Function.
                      </li>
                    </ol>
                  )}
                  {(deleteErrorCode === 'API_UNREACHABLE' ||
                    deleteErrorCode === 'API_ROUTE_NOT_FOUND' ||
                    deleteErrorCode === 'HTTP_404' ||
                    deleteErrorCode === 'HTTP_500') && (
                    <p className="text-[11px] text-rose-700">
                      Serverless Function <code className="font-mono">/api/admin/users</code> tidak merespons dengan benar di hosting.
                      Buka <code className="font-mono">/api/health</code> pada domain hosting Anda untuk memeriksa status server API.
                    </p>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeleteTargetUid(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDeleteAccount}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deleting ? 'Menghapus Akun...' : 'Ya, Hapus Permanen'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showBulkModal && (
        <BulkAddAccountsModal
          existingUsers={users}
          onClose={() => setShowBulkModal(false)}
          onSuccess={(createdCount) => {
            setShowBulkModal(false);
            setFeedback(
              `${createdCount} akun staf baru berhasil dibuat di Supabase Authentication dan Data Akun.`
            );
          }}
        />
      )}
    </div>
  );
}
