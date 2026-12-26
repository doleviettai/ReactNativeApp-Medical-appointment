import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { DEMO_RESET_CODE } from "@/core/data/mock-db";
import { isRemote } from "@/core/data/remote";
import { isEmail, validateNewPassword } from "@/core/domain/profile-rules";
import { Spacing } from "@/shared/theme/theme";
import { useTheme } from "@/shared/theme/use-theme";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/feedback";
import { NewPasswordFields } from "@/shared/ui/new-password-fields";
import { TextField } from "@/shared/ui/text-field";
import { useToast } from "@/shared/ui/toast";

import { useForgotPassword } from "../hooks/use-forgot-password";
import { AuthError } from "./auth-error";
import { AuthLayout } from "./auth-layout";

/** Forgot password. `linkCode` is what the link in the email carries; without it the user starts with their email. */
export function ForgotPassword(link: {
  linkCode?: string;
  linkFailed: boolean;
}) {
  const theme = useTheme();
  const toast = useToast();
  const flow = useForgotPassword(link);
  const [touched, setTouched] = useState(false);
  const [code, setCode] = useState("");
  const [form, setForm] = useState({ password: "", confirmPassword: "" });

  const failure = <AuthError code={flow.error} />;
  const backToLogin = (
    <Button
      title="Quay lại đăng nhập"
      variant="ghost"
      onPress={() => router.replace("/login")}
      fullWidth
    />
  );

  if (flow.step === "checking") {
    return (
      <AuthLayout
        mode="recover"
        title="Đặt lại mật khẩu"
        description="Đang kiểm tra liên kết trong email…"
      >
        <ActivityIndicator
          size="large"
          color={theme.primary}
          accessibilityLabel="Đang kiểm tra liên kết"
        />
      </AuthLayout>
    );
  }

  if (flow.step === "password") {
    const errors = touched ? validateNewPassword(form) : {};
    const save = async () => {
      setTouched(true);
      if (Object.keys(validateNewPassword(form)).length) return;
      const signedIn = await flow.save(form.password);
      if (signedIn === null) return;
      toast({
        tone: "success",
        title: "Đã đặt mật khẩu mới.",
        description: signedIn
          ? undefined
          : "Mời bạn đăng nhập bằng mật khẩu mới.",
      });
      // When signed in, the root layout opens the portal of the account by itself.
      if (!signedIn) router.replace("/login");
    };
    return (
      <AuthLayout
        mode="recover"
        title="Đặt mật khẩu mới"
        description="Tạo mật khẩu mới cho tài khoản của bạn."
      >
        <View style={styles.form}>
          {failure}
          <NewPasswordFields
            value={form}
            onChange={setForm}
            errors={errors}
            onSubmit={save}
          />
          <Button
            title="Lưu mật khẩu mới"
            size="lg"
            icon="checkmark"
            loading={flow.busy}
            onPress={save}
            fullWidth
          />
        </View>
      </AuthLayout>
    );
  }

  if (flow.step === "sent") {
    const codeError =
      touched && !/^\d{6,10}$/.test(code)
        ? "Nhập đủ các chữ số trong email."
        : "";
    const check = async () => {
      setTouched(true);
      if (!/^\d{6,10}$/.test(code)) return;
      if ((await flow.checkCode(code)) === null) setTouched(false);
    };
    return (
      <AuthLayout
        mode="recover"
        title="Kiểm tra email"
        description={`Nếu ${flow.email.trim()} đã đăng ký, bạn sẽ nhận được email sau ít phút. Mở email trên chính máy này rồi bấm vào liên kết.`}
      >
        <View style={styles.form}>
          {failure}
          {isRemote() ? null : (
            <Notice title="Dữ liệu dùng thử">
              Không có email thật. Nhập mã {DEMO_RESET_CODE} để tiếp tục.
            </Notice>
          )}
          <TextField
            label="Mã số trong email"
            icon="keypad-outline"
            placeholder="Ví dụ: 123456"
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 10))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            returnKeyType="done"
            onSubmitEditing={check}
            hint="Chỉ cần nhập khi email có mã số thay cho liên kết."
            error={codeError}
          />
          <Button
            title="Tiếp tục bằng mã"
            size="lg"
            loading={flow.busy}
            onPress={check}
            fullWidth
          />
          <Button
            title={
              flow.wait
                ? `Gửi lại email (chờ ${flow.wait} giây)`
                : "Gửi lại email"
            }
            variant="secondary"
            icon="mail-outline"
            disabled={flow.wait > 0 || flow.busy}
            onPress={() => void flow.send()}
            fullWidth
          />
          <Notice tone="info">
            Không thấy email? Hãy xem cả mục Thư rác, hoặc kiểm tra lại địa chỉ
            email.
          </Notice>
          <Button
            title="Dùng email khác"
            variant="ghost"
            onPress={() => {
              setTouched(false);
              setCode("");
              flow.startOver();
            }}
            fullWidth
          />
          {backToLogin}
        </View>
      </AuthLayout>
    );
  }

  const send = async () => {
    setTouched(true);
    if (!isEmail(flow.email)) return;
    if ((await flow.send()) === null) setTouched(false);
  };
  return (
    <AuthLayout
      mode="recover"
      title="Quên mật khẩu"
      description="Nhập email bạn dùng để đăng nhập. Chúng tôi sẽ gửi email giúp bạn đặt mật khẩu mới."
    >
      <View style={styles.form}>
        {failure}
        <TextField
          label="Địa chỉ email"
          icon="mail-outline"
          placeholder="ban@email.com"
          value={flow.email}
          onChangeText={flow.setEmail}
          error={
            touched && !isEmail(flow.email) ? "Nhập địa chỉ email hợp lệ." : ""
          }
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          returnKeyType="send"
          onSubmitEditing={send}
          maxLength={254}
        />
        <Button
          title={
            flow.wait
              ? `Gửi email (chờ ${flow.wait} giây)`
              : "Gửi email cho tôi"
          }
          size="lg"
          icon="mail-outline"
          loading={flow.busy}
          disabled={flow.wait > 0}
          onPress={send}
          fullWidth
        />
        {backToLogin}
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
});
