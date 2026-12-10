export interface OuraTokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
  userId: string;
  email: string | null;
}

export interface OuraPersonalInfo {
  id: string;
  age?: number | null;
  weight?: number | null;
  height?: number | null;
  biological_sex?: string | null;
  email?: string | null;
}

export interface OuraPaginatedResponse<T> {
  data: T[];
  next_token?: string | null;
}

export interface DateRangeParams {
  startDate?: string | undefined;
  endDate?: string | undefined;
}

export interface DatetimeRangeParams {
  startDatetime?: string | undefined;
  endDatetime?: string | undefined;
}
