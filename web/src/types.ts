export interface LoginResponse {
access_token: string;
token_type?: string;
}

export interface BoundingBox {
x1: number;
y1: number;
x2: number;
y2: number;
}

export interface SafetyEvent {
id: number | string;
device_id?: number | string;
camera_id?: string;
event_type: string;
confidence: number;
bbox?: BoundingBox | null;
event_time: string;
acknowledged: boolean;
acknowledged_at?: string | null;
image_url?: string | null;
crop_url?: string | null;
}

export interface DeviceInfo {
id: number | string;
name: string;
camera_id: string;
is_active?: boolean;
created_at?: string;
}

export interface HealthStatus {
status: string;
db?: string;
storage?: string;
}

export interface EventFilters {
eventType: string;
cameraId: string;
acknowledged: string;
}